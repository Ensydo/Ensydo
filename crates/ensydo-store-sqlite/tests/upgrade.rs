//! An app update opening a store an older release wrote (zrVb0iBW): each fixture in
//! `fixtures/upgrade/` is a file written by that tag's own store, core and kernel, with changes
//! still waiting to be sent, and next to it what the tag read from it (its README.md says how
//! they were made). Today's code must read exactly that, send what waits, and lose nothing,
//! also when the app is killed while it opens the older file for the first time.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]
#![expect(
    clippy::disallowed_methods,
    reason = "the fixtures, and copies of them in directories of the tests' own"
)]

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::{
    Answer, CachedCalendar, Core, Effect, Event, Request, Secrets, ServerOp, SyncOp,
};
use ensydo_kernel::encoding::from_base64;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::sync::open::{OpenJob, OpenResult, open_records};
use ensydo_kernel::sync::storage::{LocalRecord, comment_task_of, is_cold, parent_of};
use ensydo_kernel::tags::tag_key;
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::js::Record;
use ensydo_types::payload::parse_payload;
use ensydo_types::protocol::{Accepted, PullResponse, PushRecord, PushRequest, PushResponse};
use ensydo_types::wire::{decode_wire, encode_wire};
use rusqlite::Connection;
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// The releases whose files are read. Add one with its fixtures.
const TAGS: [&str; 4] = ["v0.700.0", "v0.719.0", "v0.723.0", "v0.725.1"];

/// The fixtures' throwaway keys: the storage key, and the master key (tests/core.rs's).
const STORAGE_KEY: &str = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=";
const MASTER: [u8; 32] = [0x5c; 32];
const USER: &str = "u";
/// A week after the fixtures were written: history chunks held back are ripe.
const LATER: i64 = 1_765_600_000_000;

fn key() -> LocalKey {
    LocalKey::from_stored(STORAGE_KEY).unwrap()
}

fn open(path: &str) -> SqliteStore {
    SqliteStore::open(path, key(), &Zeroizing::new([7; 32])).unwrap()
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/upgrade")
}

/// What the tag read from its file.
struct Fixture {
    tag: &'static str,
    records: Vec<Value>,
    meta: BTreeMap<String, String>,
    calendars: Vec<CachedCalendar>,
}

impl Fixture {
    fn load(tag: &'static str) -> Self {
        let text = std::fs::read_to_string(fixtures().join(format!("{tag}.fixture.json"))).unwrap();
        let mut json: Value = serde_json::from_str(&text).unwrap();
        let mut take = |k: &str| json.get_mut(k).unwrap().take();
        Self {
            tag,
            records: serde_json::from_value(take("records")).unwrap(),
            meta: serde_json::from_value(take("meta")).unwrap(),
            calendars: serde_json::from_value(take("calendars")).unwrap(),
        }
    }

    fn parsed(&self) -> Vec<LocalRecord> {
        self.records
            .iter()
            .map(|r| serde_json::from_value(r.clone()).unwrap())
            .collect()
    }

    /// A copy of the tag's file in a directory of its own.
    fn copy(&self, name: &str) -> Dir {
        let dir = Dir::new(&format!("{}-{name}", self.tag));
        std::fs::copy(fixtures().join(format!("{}.db", self.tag)), dir.file()).unwrap();
        dir
    }
}

/// A directory of the test's own, emptied; removed when dropped.
struct Dir(PathBuf);

impl Dir {
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("ensydo-upgrade-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn file(&self) -> String {
        self.0.join("store.db").to_str().unwrap().to_owned()
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn type_of(r: &LocalRecord) -> &str {
    r.payload
        .as_ref()
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

fn field<'r>(r: &'r LocalRecord, name: &str) -> Option<&'r Value> {
    r.payload.as_ref()?.get("fields")?.get(name)
}

fn ids(records: &[LocalRecord]) -> BTreeSet<String> {
    records.iter().map(|r| r.id.clone()).collect()
}

fn ids_where(records: &[LocalRecord], f: impl Fn(&LocalRecord) -> bool) -> BTreeSet<String> {
    records
        .iter()
        .filter(|r| f(r))
        .map(|r| r.id.clone())
        .collect()
}

fn as_values(mut records: Vec<LocalRecord>) -> Vec<Value> {
    records.sort_by(|a, b| a.id.cmp(&b.id));
    records
        .iter()
        .map(|r| serde_json::to_value(r).unwrap())
        .collect()
}

/// Today's store reads what the tag read, by every way of reading.
fn assert_reads(s: &SqliteStore, f: &Fixture, path: &str) {
    let tag = f.tag;
    let want = f.parsed();
    assert_eq!(as_values(s.all().unwrap()), f.records, "{tag}: records");

    let all: Vec<String> = ids(&want).into_iter().collect();
    let many = s.get_many(&all).unwrap().into_iter().flatten().collect();
    assert_eq!(as_values(many), f.records, "{tag}: get_many");
    let versions: BTreeSet<_> = s.versions().unwrap().into_iter().collect();
    let wanted: BTreeSet<_> = want.iter().map(|r| (r.id.clone(), r.rev, r.seq)).collect();
    assert_eq!(versions, wanted, "{tag}: versions");
    assert_eq!(
        ids(&s.dirty().unwrap()),
        ids_where(&want, |r| r.dirty),
        "{tag}: dirty"
    );
    assert_eq!(
        ids(&s.pending().unwrap()),
        ids_where(&want, |r| r.pending.is_some()),
        "{tag}: pending"
    );
    for space in want.iter().map(|r| &r.space_id).collect::<BTreeSet<_>>() {
        assert_eq!(
            ids(&s.by_space(space).unwrap()),
            ids_where(&want, |r| &r.space_id == space),
            "{tag}: by_space {space}"
        );
    }
    assert_eq!(
        ids(&s.list_records().unwrap()),
        ids_where(&want, |r| type_of(r) == "list"),
        "{tag}: list_records"
    );
    let cutoff = "2026-01-01T00:00:00.000Z";
    let cold = ids_where(&want, |r| is_cold(r, cutoff));
    assert!(!cold.is_empty(), "{tag}: the fixture has no cold record");
    assert_eq!(ids(&s.cold(cutoff, None).unwrap()), cold, "{tag}: cold");
    assert_eq!(s.cold_count(cutoff, None).unwrap(), cold.len() as u64);
    assert_eq!(
        ids(&s.hot(cutoff).unwrap()),
        ids_where(&want, |r| !is_cold(r, cutoff)),
        "{tag}: hot"
    );
    let parents: BTreeSet<String> = want
        .iter()
        .filter_map(|r| parent_of(r).or_else(|| comment_task_of(r)))
        .map(str::to_owned)
        .collect();
    assert!(!parents.is_empty(), "{tag}: no subtasks or comments");
    for parent in parents {
        assert_eq!(
            ids(&s.children_of(std::slice::from_ref(&parent)).unwrap()),
            ids_where(&want, |r| parent_of(r).or_else(|| comment_task_of(r))
                == Some(parent.as_str())),
            "{tag}: children_of {parent}"
        );
    }

    for (k, v) in &f.meta {
        assert_eq!(s.get_meta(k).unwrap().as_ref(), Some(v), "{tag}: meta {k}");
    }
    let db = Connection::open(path).unwrap();
    let mut q = db.prepare("select key from meta order by key").unwrap();
    let keys: Vec<String> = q
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        keys,
        f.meta.keys().cloned().collect::<Vec<_>>(),
        "{tag}: meta keys"
    );
    assert_eq!(s.calendars().unwrap(), f.calendars, "{tag}: calendars");
    assert_tags(s, f);
}

/// The tag index is complete and finds every tagged item (each tag, and the tags it's inside),
/// and a habit's logs.
fn assert_tags(s: &SqliteStore, f: &Fixture) {
    let tag = f.tag;
    let want = f.parsed();
    let tags_of = |r: &LocalRecord| -> Vec<String> {
        field(r, "tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(tag_key)
            .collect()
    };
    let mut paths = BTreeSet::new();
    for t in want.iter().flat_map(&tags_of) {
        let parts: Vec<&str> = t.split('/').collect();
        for n in 1..=parts.len() {
            paths.insert(parts.iter().take(n).copied().collect::<Vec<_>>().join("/"));
        }
    }
    assert!(paths.len() > 3, "{tag}: too few tags: {paths:?}");
    // (The tag index is exact here; while it's not complete, `tagged` gives every record.)
    for path in &paths {
        let under = format!("{path}/");
        let expected = ids_where(&want, |r| {
            type_of(r) == "item"
                && tags_of(r)
                    .iter()
                    .any(|t| t == path || t.starts_with(&under))
        });
        assert_eq!(
            ids(&s.tagged(path).unwrap()),
            expected,
            "{tag}: tagged {path}"
        );
        assert_eq!(
            ids(&s.tagged(&path.to_uppercase()).unwrap()),
            expected,
            "{tag}: tagged {path} in capitals"
        );
    }
    let logs: Vec<&LocalRecord> = want.iter().filter(|r| type_of(r) == "habitLog").collect();
    assert!(!logs.is_empty(), "{tag}: no habit logs");
    for log in &logs {
        let habit = field(log, "habit").and_then(Value::as_str).unwrap();
        assert_eq!(
            ids(&s.habit_logs(&log.space_id, habit).unwrap()),
            ids_where(&want, |r| type_of(r) == "habitLog"
                && field(r, "habit").and_then(Value::as_str) == Some(habit)),
            "{tag}: habit_logs {habit}"
        );
    }
}

/// Every table and index of the file, and every row, as text.
fn contents(path: &str) -> Vec<String> {
    let db = Connection::open(path).unwrap();
    let mut out = Vec::new();
    let mut rows = |sql: &str| {
        let mut q = db.prepare(sql).unwrap();
        let n = q.column_count();
        let mut found = q.query([]).unwrap();
        while let Some(row) = found.next().unwrap() {
            let cells: Vec<rusqlite::types::Value> = (0..n).map(|i| row.get(i).unwrap()).collect();
            out.push(format!("{cells:?}"));
        }
    };
    rows("select name, sql from sqlite_master order by name");
    rows("pragma user_version");
    rows("select * from records order by id");
    rows("select * from meta order by key");
    rows("select * from calendars order by id");
    rows("select * from moved_rows order by id");
    rows("select * from record_tags order by tag, id");
    out
}

#[test]
fn every_tags_file_reads_as_the_tag_read_it_and_a_second_open_changes_nothing() {
    for tag in TAGS {
        let f = Fixture::load(tag);
        assert!(
            f.records.iter().any(|r| r["dirty"] == true),
            "{tag}: nothing waits"
        );
        assert!(
            f.records.iter().any(|r| r["dirty"] == false),
            "{tag}: all waits"
        );
        assert!(
            f.meta.get("purges").is_some_and(|p| p.contains("doomed")),
            "{tag}: no purge waits"
        );
        // Today's schema takes every record: one it refused would arrive unread on another
        // device (a clean one isn't sent again, so the sync test below wouldn't see it).
        let refused: Vec<String> = f
            .parsed()
            .iter()
            .filter_map(|r| {
                let json = serde_json::to_string(r.payload.as_ref()?).unwrap();
                let e = parse_payload(&json, LATER).err()?;
                Some(format!("{} {}: {e:?}", type_of(r), r.id))
            })
            .collect();
        assert!(refused.is_empty(), "{tag}: {refused:#?}");
        let dir = f.copy("read");
        let path = dir.file();
        assert_reads(&open(&path), &f, &path);
        let after = contents(&path);
        assert_reads(&open(&path), &f, &path);
        assert_eq!(contents(&path), after, "{tag}: the second open wrote");
    }
}

// ── Killed during the first open ────────────────────────────────────────────────────────────

/// The statements today's open adds to the tag's file, in the order it runs them: what a new
/// file of today has and the old one hasn't (`sqlite_master` keeps the order of creation). Each
/// is a transaction of its own, so a kill leaves some first few of them.
fn added_by_today(old: &str) -> Vec<String> {
    let dir = Dir::new("today");
    drop(open(&dir.file()));
    let names = |path: &str| -> Vec<(String, String)> {
        let db = Connection::open(path).unwrap();
        let mut q = db
            .prepare("select name, sql from sqlite_master where sql is not null order by rowid")
            .unwrap();
        q.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let had: BTreeSet<String> = names(old).into_iter().map(|(n, _)| n).collect();
    names(&dir.file())
        .into_iter()
        .filter(|(n, _)| !had.contains(n))
        .map(|(_, sql)| sql)
        .collect()
}

#[test]
fn a_kill_between_any_two_statements_of_the_first_open_loses_nothing() {
    for tag in TAGS {
        let f = Fixture::load(tag);
        let original = f.copy("original");
        let added = added_by_today(&original.file());
        if tag == "v0.700.0" {
            // The oldest file gets indexes and tables: without them this test tests nothing.
            assert!(added.len() >= 5, "{added:?}");
        }
        for done in 0..=added.len() {
            let dir = f.copy(&format!("killed-after-{done}"));
            let path = dir.file();
            let db = Connection::open(&path).unwrap();
            for sql in added.iter().take(done) {
                db.execute_batch(sql).unwrap();
            }
            drop(db);
            assert_reads(&open(&path), &f, &path);
        }
    }
}

/// The tag index is built in one transaction. A kill inside it leaves the file and its WAL as
/// they are at that moment, the transaction never committed: that image must open as well. (The
/// rows written here are junk, and there's no marker row; SQLite drops them.)
#[test]
fn a_kill_inside_the_tag_index_build_loses_nothing() {
    for tag in TAGS {
        let f = Fixture::load(tag);
        // The index as it is before its build: the schema there, no rows.
        let dir = f.copy("indexing");
        let path = dir.file();
        drop(open(&path));
        let db = Connection::open(&path).unwrap();
        db.execute_batch("delete from record_tags; pragma wal_checkpoint(truncate);")
            .unwrap();
        // A small cache spills the uncommitted pages into the WAL.
        db.execute_batch("pragma cache_size = 1; begin immediate;")
            .unwrap();
        for n in 0..2000 {
            db.execute(
                "insert into record_tags (tag, id) values (?, ?)",
                [format!("junk{n:0>64}"), format!("id{n}")],
            )
            .unwrap();
        }
        let image = Dir::new(&format!("{tag}-crashed"));
        std::fs::copy(&path, image.file()).unwrap();
        let wal = format!("{path}-wal");
        assert!(
            std::fs::metadata(&wal).unwrap().len() > 0,
            "nothing spilled: not the image of a kill"
        );
        std::fs::copy(&wal, format!("{}-wal", image.file())).unwrap();
        drop(db);
        assert_reads(&open(&image.file()), &f, &image.file());
    }
}

// ── Sending what waited ─────────────────────────────────────────────────────────────────────

/// Today's core on the store, and a server that accepts every push and keeps what it got.
struct Shell {
    core: Core,
    store: SqliteStore,
    seq: u64,
    lists: Vec<String>,
    pushed: Vec<PushRecord>,
    purged: Vec<String>,
    done: Vec<(Call, Option<String>)>,
}

impl Shell {
    fn event(&mut self, e: Event) {
        let mut open: Vec<Request> = Vec::new();
        let first = self.core.update(e);
        self.take(first, &mut open);
        while let Some(r) = open.pop() {
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Server(op) => self.serve(&op),
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve(r.id.unwrap(), answer).unwrap();
            self.take(next, &mut open);
        }
    }

    fn take(&mut self, requests: Vec<Request>, open: &mut Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => open.push(r),
                (None, Effect::Sync(SyncOp::Done { call, error })) => {
                    self.done.push((call.clone(), error.clone()));
                }
                (None, _) => {}
            }
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, body, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        let body = match path.as_str() {
            "/sync/pull" => {
                let space = |id: &str, kind: &str| {
                    serde_json::from_value(
                        json!({"id": id, "kind": kind, "role": "owner", "members": 1}),
                    )
                    .unwrap()
                };
                let mut spaces = vec![space(USER, "personal")];
                spaces.extend(self.lists.iter().map(|l| space(l, "list")));
                encode_wire(&PullResponse {
                    pushed: Vec::new(),
                    spaces,
                    records: vec![],
                    purged: vec![],
                    cursors: Record(vec![(USER.into(), self.seq)]),
                    more: false,
                    epoch: Some("e1".into()),
                    restart: None,
                    shares: None,
                    identity: None,
                    trash: None,
                })
            }
            "/sync/push" => {
                let request: PushRequest = decode_wire(body).unwrap();
                let accepted = request
                    .records
                    .iter()
                    .map(|r| {
                        self.seq += 1;
                        Accepted {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            seq: self.seq,
                        }
                    })
                    .collect();
                self.purged
                    .extend(request.purges.iter().map(|p| p.id.clone()));
                self.pushed.extend(request.records);
                encode_wire(&PushResponse {
                    accepted,
                    conflicts: vec![],
                    purged: vec![],
                    deleted_spaces: vec![],
                    refused: None,
                    full: None,
                    paused: None,
                })
            }
            _ => {
                return Answer::Failed {
                    message: format!("no {path} here"),
                };
            }
        };
        Answer::Response {
            status: 200,
            body: body.unwrap(),
        }
    }
}

/// A pushed record decrypted, as another device would read it.
fn decrypted(r: &PushRecord, keys: &BTreeMap<String, Vec<u8>>) -> Value {
    let job = OpenJob {
        space_id: r.space_id.clone(),
        id: r.id.clone(),
        key_id: r.key_id.clone(),
        key: Zeroizing::new(
            keys.get(&r.key_id)
                .unwrap_or_else(|| panic!("no key {}", r.key_id))
                .clone(),
        ),
        data: r.ciphertext.clone(),
    };
    match open_records(&[job], LATER).remove(0) {
        OpenResult::Payload(p) => Value::Object(p),
        other => panic!("{} doesn't open: {other:?}", r.id),
    }
}

/// The one thing today's core adds by itself: the settings name the user's Inbox, one of the
/// lists marked as it. Takes that out again (`payload` reads as `was` then) and says whether it
/// was there.
fn named_inbox(
    payload: &mut serde_json::Map<String, Value>,
    was: &LocalRecord,
    before: &[LocalRecord],
) -> bool {
    if type_of(was) != "settings" || field(was, "inbox").is_some() {
        return false;
    }
    let Some(named) = payload
        .get_mut("fields")
        .and_then(|f| f.as_object_mut()?.remove("inbox"))
    else {
        return false;
    };
    let list = before.iter().find(|r| named == *r.id).unwrap();
    assert_eq!((type_of(list), &list.space_id), ("list", &list.id));
    assert_eq!(field(list, "inbox"), Some(&Value::Bool(true)));
    // Each field keeps its time: as `ts`, now that the record's own is the Inbox's.
    let was = was.payload.as_ref().unwrap();
    if !was.contains_key("ts") {
        let ts = payload.remove("ts").unwrap();
        assert!(ts.as_object().unwrap().values().all(|t| *t == was["t"]));
    }
    payload.insert("t".into(), was["t"].clone());
    true
}

#[test]
fn todays_core_sends_what_waited_and_keeps_the_rest() {
    for tag in TAGS {
        let f = Fixture::load(tag);
        let before = f.parsed();
        let mut keys = BTreeMap::from([("master".to_owned(), MASTER.to_vec())]);
        for r in before.iter().filter(|r| type_of(r) == "key") {
            let p = r.payload.as_ref().unwrap();
            keys.insert(
                format!("{}:{}", p["spaceId"].as_str().unwrap(), p["version"]),
                from_base64(p["key"].as_str().unwrap()).unwrap(),
            );
        }
        // The lists the server knows: those sent before (their record is clean or was once).
        let spaces: Vec<Value> = serde_json::from_str(&f.meta["spaces"]).unwrap();
        let lists = spaces
            .iter()
            .filter(|s| s["kind"] == "list")
            .map(|s| s["id"].as_str().unwrap().to_owned())
            .collect();

        let dir = f.copy("sync");
        let path = dir.file();
        let mut shell = Shell {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0x33; 32]),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            store: open(&path),
            seq: 1000,
            lists,
            pushed: Vec::new(),
            purged: Vec::new(),
            done: Vec::new(),
        };
        shell.event(Event::Sync(SyncEvent::Open {
            now: LATER,
            user_id: USER.into(),
            before_merge: false,
        }));
        shell.event(Event::Sync(SyncEvent::Sync { now: LATER }));
        assert_eq!(
            shell.done,
            [(Call::Open, None), (Call::Sync, None)],
            "{tag}"
        );

        // Every waiting record was sent, and reads the same on the other side.
        for r in before.iter().filter(|r| r.dirty) {
            let sent = shell
                .pushed
                .iter()
                .rfind(|p| p.id == r.id)
                .unwrap_or_else(|| panic!("{tag}: {} ({}) never sent", r.id, type_of(r)));
            assert_eq!(
                (&sent.space_id, &sent.key_id, sent.base_seq),
                (&r.space_id, &r.key_id, r.seq),
                "{tag}: {}",
                r.id
            );
            let mut got = decrypted(sent, &keys);
            named_inbox(got.as_object_mut().unwrap(), r, &before);
            assert_eq!(
                got,
                Value::Object(r.payload.clone().unwrap()),
                "{tag}: {} ({})",
                r.id,
                type_of(r)
            );
        }
        // And the deletion for good.
        assert!(
            shell.purged.contains(&"doomed".to_owned()),
            "{tag}: {:?}",
            shell.purged
        );
        let waiting: Vec<Value> =
            serde_json::from_str(&shell.store.get_meta("purges").unwrap().unwrap()).unwrap();
        assert!(waiting.is_empty(), "{tag}: {waiting:?}");

        // Nothing is lost and nothing is left waiting.
        assert!(
            shell.store.dirty().unwrap().is_empty(),
            "{tag}: still dirty"
        );
        let after: BTreeMap<String, LocalRecord> = shell
            .store
            .all()
            .unwrap()
            .into_iter()
            .map(|r| (r.id.clone(), r))
            .collect();
        for r in &before {
            let now = after
                .get(&r.id)
                .unwrap_or_else(|| panic!("{tag}: {} ({}) is gone", r.id, type_of(r)));
            let mut payload = now.payload.clone();
            let named = (payload.as_mut()).is_some_and(|p| named_inbox(p, r, &before));
            assert_eq!(payload, r.payload, "{tag}: {}", r.id);
            if r.dirty || named {
                assert!(now.seq > 1000, "{tag}: {} seq {}", r.id, now.seq);
            } else {
                assert_eq!(now.seq, r.seq, "{tag}: {}", r.id);
            }
        }
        assert_eq!(shell.store.calendars().unwrap(), f.calendars, "{tag}");
        for k in ["appNote", "lastBackup", "idKey2", "deviceId"] {
            assert_eq!(
                shell.store.get_meta(k).unwrap().as_ref(),
                Some(&f.meta[k]),
                "{tag}: {k}"
            );
        }
    }
}
