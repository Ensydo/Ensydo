//! The store's file over time (VZbYkqFI): its schema's version and the tag index a file from
//! before it gets, writers on two connections at once, files that are damaged or were closed
//! uncleanly, and batches the size of a large account.
#![expect(
    clippy::unwrap_used,
    clippy::unreachable,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};

use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::{Abort, LocalRecord, StorageError};
use ensydo_store_sqlite::SqliteStore;
use rusqlite::Connection;
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// A storage key (local.fixture.json's).
const KEY: &str = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=";

fn key() -> LocalKey {
    LocalKey::from_stored(KEY).unwrap()
}

/// A seed no other store of this run had, as the shell gives each open a fresh one.
fn seed() -> Zeroizing<[u8; 32]> {
    static OPENS: AtomicU8 = AtomicU8::new(100);
    Zeroizing::new([OPENS.fetch_add(1, Ordering::Relaxed); 32])
}

/// A directory of the test's own, emptied; removed when dropped.
struct Dir(PathBuf);

impl Dir {
    #[expect(
        clippy::disallowed_methods,
        reason = "the test's files, in a directory of its own"
    )]
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("ensydo-durability-{name}-{}", std::process::id()));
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

fn open(path: &str) -> SqliteStore {
    SqliteStore::open(path, key(), &seed()).unwrap()
}

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => unreachable!(),
    }
}

/// An item in list `L` with `tags`.
fn item(id: &str, tags: &[&str]) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: "L".into(),
        key_id: "k".into(),
        payload: Some(obj(json!({
            "type": "item", "schema": 4, "ts": {},
            "fields": { "title": format!("task {id}"), "order": "a0", "tags": tags },
        }))),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// Stores `records` with one `modify`.
fn store(s: &SqliteStore, records: &[LocalRecord]) {
    let ids: Vec<String> = records.iter().map(|r| r.id.clone()).collect();
    let mut by_id: std::collections::BTreeMap<&str, &LocalRecord> =
        records.iter().map(|r| (r.id.as_str(), r)).collect();
    s.modify(&ids, &mut |_, id| Ok(by_id.remove(id).cloned()))
        .unwrap();
}

fn user_version(path: &str) -> i64 {
    Connection::open(path)
        .unwrap()
        .query_row("pragma user_version", [], |row| row.get(0))
        .unwrap()
}

fn set_user_version(path: &str, v: i64) {
    Connection::open(path)
        .unwrap()
        .pragma_update(None, "user_version", v)
        .unwrap();
}

fn open_err(path: &str) -> String {
    match SqliteStore::open(path, key(), &seed()) {
        Ok(_) => unreachable!("opened {path}"),
        Err(StorageError(e)) => e,
    }
}

// ── The schema's version ────────────────────────────────────────────────────────────────────

#[test]
fn a_new_file_gets_the_schemas_version_and_keeps_it_across_opens() {
    let dir = Dir::new("version");
    let path = dir.file();
    {
        let s = open(&path);
        store(&s, &[item("a", &[])]);
    }
    assert_eq!(user_version(&path), 2);
    let s = open(&path);
    assert_eq!(s.get("a").unwrap().unwrap().id, "a");
    assert_eq!(user_version(&path), 2);
}

#[test]
fn a_file_of_another_version_is_refused_and_left_as_it_was() {
    let dir = Dir::new("other-version");
    let path = dir.file();
    {
        let s = open(&path);
        store(&s, &[item("a", &[])]);
    }
    // 1: the unsealed schema from before (never shipped); 3: a file a newer app wrote.
    for v in [1, 3] {
        set_user_version(&path, v);
        let e = open_err(&path);
        assert!(e.contains(&format!("version {v}")), "{e}");
        // Refused, not "migrated": the version and the rows stay for the app that reads them.
        assert_eq!(user_version(&path), v);
        let rows: i64 = Connection::open(&path)
            .unwrap()
            .query_row("select count(*) from records", [], |row| row.get(0))
            .unwrap();
        assert_eq!(rows, 1);
    }
    set_user_version(&path, 2);
    assert_eq!(open(&path).get("a").unwrap().unwrap().id, "a");
}

#[test]
fn the_reader_refuses_a_file_another_version_took_over() {
    let dir = Dir::new("reader-version");
    let path = dir.file();
    let s = open(&path);
    set_user_version(&path, 3);
    let Err(StorageError(e)) = s.reader() else {
        unreachable!("a reader on a file of version 3")
    };
    assert!(e.contains("version 3"), "{e}");
}

#[test]
fn a_file_from_before_the_tag_index_gets_it_built_on_open() {
    let dir = Dir::new("tag-index");
    let path = dir.file();
    {
        let s = open(&path);
        store(
            &s,
            &[item("a", &["home"]), item("b", &["work"]), item("c", &[])],
        );
        assert_eq!(s.tagged("home").unwrap().len(), 1);
    }
    // A file from before the index: the table there, but empty (no rows, no "complete" row).
    Connection::open(&path)
        .unwrap()
        .execute("delete from record_tags", [])
        .unwrap();
    let s = open(&path);
    let ids = |rs: Vec<LocalRecord>| rs.into_iter().map(|r| r.id).collect::<Vec<_>>();
    assert_eq!(ids(s.tagged("home").unwrap()), ["a"]);
    assert_eq!(ids(s.tagged("work").unwrap()), ["b"]);
    // Built once: a record tagged later is indexed as it's written, not by another rebuild.
    store(&s, &[item("d", &["home"])]);
    drop(s);
    let s = open(&path);
    let mut home = ids(s.tagged("home").unwrap());
    home.sort();
    assert_eq!(home, ["a", "d"]);
}

// ── Writers at once ─────────────────────────────────────────────────────────────────────────

/// Two shells' worth of writers (the app and a widget, say) on one file, each with its own
/// connection: every write lands, none fails on the other's lock.
#[test]
fn writers_on_separate_connections_all_land() {
    let dir = Dir::new("writers");
    let path = dir.file();
    drop(open(&path));
    const WRITERS: usize = 4;
    const EACH: usize = 100;
    std::thread::scope(|scope| {
        for w in 0..WRITERS {
            let path = &path;
            scope.spawn(move || {
                let s = open(path);
                // In small transactions, so the writers take turns many times.
                for chunk in 0..EACH / 10 {
                    let records: Vec<LocalRecord> = (0..10)
                        .map(|i| item(&format!("w{w}-{}", chunk * 10 + i), &["t"]))
                        .collect();
                    store(&s, &records);
                }
            });
        }
    });
    let s = open(&path);
    assert_eq!(s.all().unwrap().len(), WRITERS * EACH);
    assert_eq!(s.tagged("t").unwrap().len(), WRITERS * EACH);
}

/// A read-modify-write (`updateMeta`) on two connections at once loses no update: each runs in
/// a transaction that takes the write lock before it reads.
#[test]
fn read_modify_writes_on_separate_connections_lose_no_update() {
    let dir = Dir::new("counter");
    let path = dir.file();
    drop(open(&path));
    const WRITERS: u64 = 4;
    const EACH: u64 = 50;
    std::thread::scope(|scope| {
        for _ in 0..WRITERS {
            let path = &path;
            scope.spawn(move || {
                let s = open(path);
                for _ in 0..EACH {
                    s.update_meta("n", &mut |cur| {
                        let n: u64 = cur.map_or(0, |v| v.parse().unwrap());
                        Some((n + 1).to_string())
                    })
                    .unwrap();
                }
            });
        }
    });
    let n = open(&path).get_meta("n").unwrap().unwrap();
    assert_eq!(n, (WRITERS * EACH).to_string());
}

/// A reader keeps its snapshot while writers on other connections commit, then sees them all.
#[test]
fn a_reader_sees_whole_commits_while_writers_run() {
    let dir = Dir::new("reader-writers");
    let path = dir.file();
    let s = open(&path);
    let reader = s.reader().unwrap();
    std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            let w = open(&path);
            for batch in 0..20 {
                let records: Vec<LocalRecord> = (0..25)
                    .map(|i| item(&format!("{batch}-{i}"), &[]))
                    .collect();
                store(&w, &records);
            }
        });
        // Every read sees whole transactions: a multiple of the batch.
        while !writer.is_finished() {
            let n = reader.all().unwrap().len();
            assert_eq!(n % 25, 0, "a read saw half a transaction: {n}");
        }
    });
    assert_eq!(reader.all().unwrap().len(), 500);
}

// ── Damage and unclean closes ───────────────────────────────────────────────────────────────

/// What the app finds where its store should be, when it isn't one: an error to show, never a
/// panic, and the file left alone (it might be recoverable by hand).
#[test]
#[expect(clippy::disallowed_methods, reason = "the test's own files")]
fn a_file_that_isnt_a_store_is_refused_and_left_alone() {
    let dir = Dir::new("not-a-store");
    let path = dir.file();
    let junk = b"this is not a SQLite database, just some bytes that happen to be here".repeat(100);
    std::fs::write(&path, &junk).unwrap();
    let e = open_err(&path);
    assert!(!e.is_empty());
    assert_eq!(std::fs::read(&path).unwrap(), junk);
}

#[test]
#[expect(clippy::disallowed_methods, reason = "the test's own files")]
fn a_truncated_file_errs_instead_of_panicking() {
    let dir = Dir::new("truncated");
    let path = dir.file();
    {
        let s = open(&path);
        let records: Vec<LocalRecord> = (0..500).map(|i| item(&format!("r{i}"), &["x"])).collect();
        store(&s, &records);
    }
    // Fold the WAL into the file, then cut the file in half (a disk that filled up, a copy
    // that stopped).
    Connection::open(&path)
        .unwrap()
        .execute_batch("pragma wal_checkpoint(truncate);")
        .unwrap();
    let bytes = std::fs::read(&path).unwrap();
    std::fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    // Opening may still work (SQLite reads pages as it needs them); reading everything must
    // then fail with an error, not a panic or wrong records.
    match SqliteStore::open(&path, key(), &seed()) {
        Err(StorageError(e)) => assert!(!e.is_empty()),
        Ok(s) => match s.all() {
            Err(StorageError(e)) => assert!(!e.is_empty()),
            Ok(all) => assert!(all.len() < 500, "half a file can't hold every record"),
        },
    }
}

/// A row that doesn't open (a bit flipped on disk) fails its own read; the others still read.
#[test]
fn a_damaged_row_fails_alone() {
    let dir = Dir::new("damaged-row");
    let path = dir.file();
    {
        let s = open(&path);
        store(&s, &[item("a", &[]), item("b", &[])]);
    }
    Connection::open(&path)
        .unwrap()
        .execute(
            "update records set n = cast(zeroblob(length(n)) as blob) where id = 'a'",
            [],
        )
        .unwrap();
    let s = open(&path);
    assert!(s.get("a").is_err());
    assert_eq!(s.get("b").unwrap().unwrap().id, "b");
    // A read of everything says so rather than leaving the record out.
    assert!(s.all().is_err());
}

/// The app killed without closing the store (the OS ends it in the background): what was
/// committed is there at the next open, from the WAL.
#[test]
fn what_was_committed_survives_an_unclean_close() {
    let dir = Dir::new("unclean");
    let path = dir.file();
    let s = open(&path);
    store(&s, &[item("a", &["x"]), item("b", &[])]);
    s.set_meta("cursor", "42").unwrap();
    // Not dropped: no checkpoint, the connection never closed. (Leaked on purpose.)
    #[expect(
        clippy::mem_forget,
        reason = "an unclean close is what this test is about"
    )]
    std::mem::forget(s);
    assert!(
        Path::new(&format!("{path}-wal")).exists(),
        "the commits are still in the WAL"
    );
    let s = open(&path);
    assert_eq!(s.all().unwrap().len(), 2);
    assert_eq!(s.tagged("x").unwrap().len(), 1);
    assert_eq!(s.get_meta("cursor").unwrap().as_deref(), Some("42"));
}

/// The wrong storage key (a Keystore that lost the device's key): nothing opens, nothing is
/// read wrong, and the store's file isn't changed by trying.
#[test]
fn a_store_opened_with_another_key_reads_nothing() {
    let dir = Dir::new("other-key");
    let path = dir.file();
    {
        let s = open(&path);
        store(&s, &[item("a", &["x"])]);
        s.set_meta("cursor", "1").unwrap();
    }
    let other = LocalKey::from_stored("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=").unwrap();
    // The tag index stays (it was complete), so opening works; reading doesn't.
    let s = SqliteStore::open(&path, other, &seed()).unwrap();
    assert!(s.get("a").is_err());
    assert!(s.get_meta("cursor").is_err());
    assert!(
        s.tagged("x").unwrap().is_empty(),
        "a tag hashes differently under another key"
    );
    drop(s);
    assert_eq!(open(&path).get("a").unwrap().unwrap().id, "a");
}

// ── Large batches ───────────────────────────────────────────────────────────────────────────

/// A first sync of a large account writes its records in one go: every one lands, sealed, and
/// reads back the same.
#[test]
fn a_batch_of_twenty_thousand_records_lands_whole() {
    let dir = Dir::new("large");
    let path = dir.file();
    let s = open(&path);
    let records: Vec<LocalRecord> = (0..20_000)
        .map(|i| {
            item(
                &format!("r{i:05}"),
                if i % 10 == 0 { &["ten"] } else { &[] },
            )
        })
        .collect();
    store(&s, &records);
    drop(s);
    let s = open(&path);
    let mut all = s.all().unwrap();
    all.sort_by(|a, b| a.id.cmp(&b.id));
    assert_eq!(all, records);
    assert_eq!(s.tagged("ten").unwrap().len(), 2_000);
}

/// A batch that fails at its last record stores none of it, however large.
#[test]
fn a_large_batch_that_aborts_at_the_end_stores_nothing() {
    let s = SqliteStore::open_in_memory(key(), &seed()).unwrap();
    store(&s, &[item("kept", &[])]);
    let ids: Vec<String> = (0..20_000).map(|i| format!("r{i:05}")).collect();
    let last = ids.last().unwrap().clone();
    let err = s
        .modify(&ids, &mut |_, id| {
            if id == last {
                return Err(Abort);
            }
            Ok(Some(item(id, &["t"])))
        })
        .unwrap_err();
    assert_eq!(err, StorageError::aborted());
    let all = s.all().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].id, "kept");
    assert!(s.tagged("t").unwrap().is_empty());
}

// ── A device that is full ───────────────────────────────────────────────────────────────────

/// A clean close takes the `-shm` file away, and a full device has no room for a new one. The
/// child is this test again, under a limit on how long a file may get that stands in for it:
/// a little less than the `-shm`'s 32 KB, so making one fails as it does on a full disk.
#[test]
#[expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "the child process that runs under the limit, and how long it waits"
)]
fn a_store_closed_cleanly_opens_on_a_full_device_and_saves_again_once_there_is_room() {
    const FILE: &str = "ENSYDO_FULL_DEVICE_STORE";
    let more: Vec<LocalRecord> = (0..200).map(|n| item(&format!("n{n}"), &[])).collect();
    if let Ok(path) = std::env::var(FILE) {
        let s = open(&path);
        assert_eq!(s.all().unwrap().len(), 50);
        // No second connection: at once, not after waiting for the file.
        let asked = std::time::Instant::now();
        assert!(s.reader().is_err());
        assert!(asked.elapsed() < std::time::Duration::from_secs(1));
        let ids: Vec<String> = more.iter().map(|r| r.id.clone()).collect();
        assert!(
            s.modify(&ids, &mut |_, id| Ok(Some(item(id, &[]))))
                .is_err(),
            "the limit doesn't hold"
        );
        assert_eq!(s.all().unwrap().len(), 50);
        // The same connection saves what there is room for.
        store(&s, &[item("small", &[])]);
        assert_eq!(s.all().unwrap().len(), 51);
        return;
    }
    let dir = Dir::new("full");
    let path = dir.file();
    let old: Vec<LocalRecord> = (0..50).map(|n| item(&format!("o{n}"), &[])).collect();
    store(&open(&path), &old);
    assert!(!Path::new(&format!("{path}-shm")).exists());
    let child = std::process::Command::new("sh")
        .args(["-c", "trap '' XFSZ; ulimit -f 60; exec \"$0\" --exact a_store_closed_cleanly_opens_on_a_full_device_and_saves_again_once_there_is_room"])
        .arg(std::env::current_exe().unwrap())
        .env(FILE, &path)
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stdout)
    );
    let s = open(&path);
    assert!(s.reader().is_ok());
    store(&s, &more);
    assert_eq!(s.all().unwrap().len(), 251);
}
