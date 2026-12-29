//! The move from the Capacitor app (`moved_in`): rows the web app sealed (the kernel's fixture)
//! and plain ones from before, the storage key's rules, keys that stay out, and a file that's
//! whole after its journal was folded in.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};

use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::seal_key;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_store_sqlite::SqliteStore;
use ensydo_store_sqlite::moved_in::{
    Counts, KeyChoice, MoveIn, OldKey, SignedIn, signed_in, storage_key,
};
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const FIXTURE: &str = include_str!("../../ensydo-kernel/fixtures/local.fixture.json");
const DB: &str = "ensydo-u1";

fn fixture() -> Value {
    serde_json::from_str(FIXTURE).unwrap()
}

fn stored_key() -> String {
    fixture()["key"].as_str().unwrap().to_owned()
}

fn key() -> LocalKey {
    LocalKey::from_stored(&stored_key()).unwrap()
}

/// Repeatable bytes that are no literal.
struct Xor(u64);
impl Random for Xor {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            *b = self.0.to_le_bytes()[0];
        }
    }
}

fn seed() -> Zeroizing<[u8; 32]> {
    static OPENS: AtomicU8 = AtomicU8::new(1);
    Zeroizing::new([OPENS.fetch_add(1, Ordering::Relaxed); 32])
}

struct Dir(PathBuf);
impl Dir {
    #[expect(
        clippy::disallowed_methods,
        reason = "the test's files, in a directory of its own"
    )]
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ensydo-move-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn file(&self) -> String {
        self.0.join("ensydo.db").to_str().unwrap().to_owned()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A fixture row as the page hands it over: bytes as `{"$b": …}`.
fn as_read(mut row: Value) -> Value {
    for k in ["n", "ct"] {
        row[k] = json!({ "$b": row[k] });
    }
    row
}

fn sealed_rows() -> Vec<Value> {
    let rows = fixture()["records"].as_array().unwrap().clone();
    rows.into_iter()
        .map(|r| as_read(r["row"].clone()))
        .collect()
}

fn plain(id: &str, title: &str) -> Value {
    json!({
        "id": id, "spaceId": "L", "keyId": "L:1", "seq": 7, "dirty": true, "rev": 3, "d": 1,
        "payload": { "type": "item", "schema": 4, "t": "0mjiohngg0000aa", "ts": {},
                     "fields": { "title": title } },
        "synced": null,
        "pending": { "space_id": "L", "id": id, "key_id": "L:1", "seq": 9,
                     "ciphertext": { "$b": to_base64(&[1, 2, 3]) } },
    })
}

/// Which format the records are in: without it, a store with records is refused.
fn schema() -> Value {
    json!({ "key": "payloadSchema", "value": PAYLOAD_SCHEMA.to_string() })
}

fn page(rows: &[Value]) -> String {
    Value::from(rows.to_vec()).to_string()
}

#[test]
fn moves_rows_the_web_app_sealed_and_plain_ones_and_they_read_the_same() {
    let dir = Dir::new("rows");
    let mut rows = sealed_rows();
    rows.push(plain("old", "Grüße 🎉"));
    let all = u64::try_from(rows.len()).unwrap();
    let good = Counts {
        good: all,
        unreadable: 0,
    };

    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    let (first, rest) = rows.split_at(4);
    into.records(&page(first)).unwrap();
    into.records(&page(rest)).unwrap();
    assert_eq!(into.check_records(&page(&rows)), Ok(good));
    into.meta(&page(&[schema()])).unwrap();
    assert_eq!(into.finish(), Ok(all));

    // As the app opens it: the content, what waits to be pushed, and what waits to be merged.
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    for r in fixture()["records"].as_array().unwrap() {
        let want = &r["record"];
        let got = store.get(want["id"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!(got.seq, want["seq"].as_u64().unwrap());
        assert_eq!(got.dirty, want["dirty"].as_bool().unwrap());
        assert_eq!(got.pending.is_some(), !want["pending"].is_null());
        let title = |p: &Value| p["fields"]["title"].clone();
        let payload = got.payload.map_or(Value::Null, Value::Object);
        assert_eq!(title(&payload), title(&want["payload"]));
    }
    let old = store.get("old").unwrap().unwrap();
    assert_eq!(old.payload.unwrap()["fields"]["title"], "Grüße 🎉");
    assert_eq!(old.pending.unwrap().ciphertext, vec![1, 2, 3]);
    assert!(store.dirty().unwrap().iter().any(|r| r.id == "old"));
}

/// A list's view type (`listLayout`, 6zRmgfRH) comes along as it is, read or (from an app that
/// didn't know it yet) kept pending, never counted as unreadable.
#[test]
fn a_view_type_record_comes_along_read_or_pending() {
    let dir = Dir::new("view-type");
    let read = json!({
        "id": "lay1", "spaceId": "u1", "keyId": "master", "seq": 4, "dirty": false, "rev": 1, "d": 1,
        "payload": { "type": "listLayout", "schema": 4, "t": "0mjiohngg0000aa", "ts": {},
                     "fields": { "list": "L", "layout": "notebook" } },
        "synced": null, "pending": null,
    });
    let pending = json!({
        "id": "lay2", "spaceId": "u1", "keyId": "master", "seq": 0, "dirty": false, "rev": 0, "d": 1,
        "payload": null, "synced": null,
        "pending": { "space_id": "u1", "id": "lay2", "key_id": "master", "seq": 5,
                     "ciphertext": { "$b": to_base64(&[4, 5, 6]) } },
    });
    let rows = [read, pending];
    let good = Counts {
        good: 2,
        unreadable: 0,
    };
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    assert_eq!(into.records(&page(&rows)), Ok(good));
    assert_eq!(into.check_records(&page(&rows)), Ok(good));
    into.meta(&page(&[schema()])).unwrap();
    assert_eq!(into.finish(), Ok(2));
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    let got = store.get("lay1").unwrap().unwrap().payload.unwrap();
    assert_eq!(got["type"], "listLayout");
    assert_eq!(got["fields"]["layout"], "notebook");
    let kept = store.get("lay2").unwrap().unwrap();
    assert!(kept.payload.is_none());
    assert_eq!(kept.pending.unwrap().ciphertext, vec![4, 5, 6]);
}

#[test]
fn the_file_alone_is_whole_after_finish() {
    let dir = Dir::new("journal");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    into.records(&page(&[plain("a", "t")])).unwrap();
    into.check_records(&page(&[plain("a", "t")])).unwrap();
    into.meta(&page(&[schema()])).unwrap();
    into.finish().unwrap();
    // The app renames only the database.
    let moved = Dir::new("journal-moved");
    std::fs::rename(dir.file(), moved.file()).unwrap();
    let store = SqliteStore::open(&moved.file(), key(), &seed()).unwrap();
    assert!(store.get("a").unwrap().is_some());
}

#[test]
fn a_row_that_doesnt_open_is_counted_and_left_out() {
    let dir = Dir::new("bad");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    let bad: Vec<Value> = fixture()["bad"]
        .as_array()
        .unwrap()
        .iter()
        .cloned()
        .map(as_read)
        .collect();
    let mut rows = bad.clone();
    rows.extend([plain("a", "t"), json!("not a row"), json!({ "id": "x" })]);
    let counts = Counts {
        good: 1,
        unreadable: u64::try_from(bad.len()).unwrap() + 2,
    };
    assert_eq!(into.records(&page(&rows)), Ok(counts));
    assert_eq!(into.check_records(&page(&rows)), Ok(counts));
    into.meta(&page(&[schema()])).unwrap();
    assert_eq!(into.finish(), Ok(1));
}

/// Else the server never sends its copy of the one left out again.
#[test]
fn a_record_left_out_makes_the_next_sync_ask_for_everything() {
    for (name, extra, want) in [
        ("whole", None, "{\"L\":7}"),
        ("lost", Some(json!({ "id": "x" })), r#"{"L":0}"#),
    ] {
        let dir = Dir::new(&format!("cursors-{name}"));
        let mut rows = vec![plain("old", "a")];
        rows.extend(extra);
        let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
        into.records(&page(&rows)).unwrap();
        let cursors = json!({ "key": "cursors", "value": "{\"L\":7}" });
        into.meta(&page(&[cursors, schema()])).unwrap();
        into.check_records(&page(&rows)).unwrap();
        assert_eq!(into.finish(), Ok(1));
        let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
        assert_eq!(store.get_meta("cursors").unwrap().as_deref(), Some(want));
    }
}

#[test]
fn the_second_read_finds_a_missing_or_changed_record() {
    let dir = Dir::new("check");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    into.records(&page(&[plain("a", "one")])).unwrap();
    assert!(into.check_records(&page(&[plain("a", "two")])).is_err());
    let missing = into.check_records(&page(&[plain("secret-id", "secret title")]));
    // The error says nothing of the record.
    assert!(!missing.unwrap_err().0.contains("secret"));
    let broken = into.records("[{\"id\":\"secret");
    assert!(!broken.unwrap_err().0.contains("secret"));
}

/// A second read cut short proves nothing about the rest.
#[test]
fn a_store_that_wasnt_compared_whole_isnt_finished() {
    let dir = Dir::new("short");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    into.records(&page(&[plain("a", "one"), plain("b", "two")]))
        .unwrap();
    into.check_records(&page(&[plain("a", "one")])).unwrap();
    assert!(into.finish().is_err());
}

/// A copy takes what the store keeps as it was, and goes on past the rest: a move would fail.
#[test]
fn a_copy_leaves_out_what_the_store_doesnt_give_back() {
    let dir = Dir::new("copy");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    // A stand-in for a record that never reads back the same: it's gone as soon as it's written.
    rusqlite::Connection::open(dir.file())
        .unwrap()
        .execute_batch(
            "create trigger gone after insert on records when new.id = 'b'
             begin delete from records where id = 'b'; end",
        )
        .unwrap();
    into.meta(&page(&[schema()])).unwrap();
    let broken = json!({ "id": "d", "ct": { "$b": "AAAA" } });
    let rows = [plain("a", "one"), plain("b", "two"), plain("c", "three")];
    let counts = into.copy_records(&page(&rows)).unwrap();
    assert_eq!((counts.good, counts.unreadable), (2, 1));
    let counts = into.copy_records(&page(&[broken])).unwrap();
    assert_eq!((counts.good, counts.unreadable), (0, 1));
    assert_eq!(into.finish().unwrap(), 2);
}

/// Whose it is stays known without any key, also of a store that was only begun.
#[test]
fn a_moved_store_says_whose_it_is() {
    let dir = Dir::new("owner");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    // Not one the old database names.
    into.meta(&page(&[json!({ "key": "storeOwner", "value": "u2" })]))
        .unwrap();
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    assert_eq!(store.get_meta("storeOwner").unwrap().as_deref(), Some("u1"));
    drop(store);
    // Meta values alone (a run cut short) are something too.
    assert!(MoveIn::open(&dir.file(), key(), &seed(), "u1").is_err());
}

#[test]
fn doesnt_move_into_a_store_that_holds_something() {
    let dir = Dir::new("live");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    into.records(&page(&[plain("a", "t")])).unwrap();
    into.check_records(&page(&[plain("a", "t")])).unwrap();
    into.meta(&page(&[schema()])).unwrap();
    into.finish().unwrap();
    assert!(MoveIn::open(&dir.file(), key(), &seed(), "u1").is_err());
}

#[test]
fn meta_values_come_along_but_the_old_keys_dont() {
    let dir = Dir::new("meta");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    let sealed = &fixture()["strings"][0];
    let id = sealed["id"].as_str().unwrap();
    let rows = [
        json!({ "key": id, "value": sealed["sealed"] }),
        json!({ "key": "cursors", "value": "{\"L\":4}" }),
        json!({ "key": "clock", "value": "lk1:AAAA" }),
        json!({ "key": "purges", "value": "lk1:AAAA" }),
        json!({ "key": "localKey", "value": stored_key() }),
        json!({ "key": "localKeys", "value": "{}" }),
    ];
    assert_eq!(
        into.meta(&page(&rows)),
        Ok(Counts {
            good: 2,
            unreadable: 1
        })
    );
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    assert_eq!(
        store.get_meta(id).unwrap().as_deref(),
        sealed["value"].as_str()
    );
    assert_eq!(
        store.get_meta("cursors").unwrap().as_deref(),
        Some("{\"L\":4}")
    );
    assert_eq!(store.get_meta("localKey").unwrap(), None);
    assert_eq!(store.get_meta("localKeys").unwrap(), None);
}

#[test]
fn an_accounts_binding_is_taken_over_only_if_it_opens() {
    let dir = Dir::new("bind");
    let mut rng = Xor(5);
    let (copy, master) = (rng.array::<32>(), rng.array::<32>());
    let sealed = seal_key(&mut rng, &copy, &master, "device:u1").unwrap();
    let sealed = serde_json::to_string(&sealed).unwrap();
    let copy = to_base64(&copy);
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    assert!(!into.bind("u2", &sealed, &copy).unwrap());
    assert!(into.bind("u1", &sealed, &copy).unwrap());
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    assert_eq!(store.get_meta("sealedMasterKey").unwrap(), Some(sealed));
    assert_eq!(store.get_meta("sessionKeyCopy").unwrap(), Some(copy));
}

/// After a log-in the old data takes the fresh store's place, with its binding; never a store in use.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "a broken file, in a directory of its own"
)]
fn only_a_store_nothing_synced_into_gives_its_binding() {
    let dir = Dir::new("signed-in");
    let mut rng = Xor(6);
    let (copy, master) = (rng.array::<32>(), rng.array::<32>());
    let sealed = seal_key(&mut rng, &copy, &master, "device:u1").unwrap();
    let sealed = serde_json::to_string(&sealed).unwrap();
    let copy = to_base64(&copy);
    let read = |key, user| signed_in(&dir.file(), key, &seed(), user);
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    assert_eq!(read(key(), "u1").unwrap(), SignedIn::Unbound);
    store.set_meta("sealedMasterKey", &sealed).unwrap();
    store.set_meta("sessionKeyCopy", &copy).unwrap();
    let bound = SignedIn::Bound { sealed, copy };
    assert_eq!(read(key(), "u1").unwrap(), bound);
    assert_eq!(read(key(), "u2").unwrap(), SignedIn::Unbound);
    // Another key than the store's: the log-in didn't hold.
    let other = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
    assert_eq!(read(other, "u1").unwrap(), SignedIn::Unbound);
    // A database that fails says nothing about it: an error, so it's tried again.
    let broken = Dir::new("broken");
    std::fs::write(broken.file(), [b'x'; 8192]).unwrap();
    assert!(signed_in(&broken.file(), key(), &seed(), "u1").is_err());
    let dir = Dir::new("in-use");
    let used = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    used.records(&page(&[plain("a", "t")])).unwrap();
    drop(used);
    assert_eq!(
        signed_in(&dir.file(), key(), &seed(), "u1").unwrap(),
        SignedIn::InUse
    );
}

/// Moved after a log-in: opened with the old key, sealed with that log-in's; and one cut short
/// before it was said to be through may be moved over again.
#[test]
fn the_old_rows_come_into_the_key_of_the_store_just_signed_in_to() {
    let dir = Dir::new("over");
    let fresh = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
    let again = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
    let rows = sealed_rows();
    let into = MoveIn::over(&dir.file(), fresh, key(), &seed(), "u1").unwrap();
    let all = Counts {
        good: u64::try_from(rows.len()).unwrap(),
        unreadable: 0,
    };
    assert_eq!(into.records(&page(&rows)), Ok(all));
    assert_eq!(into.check_records(&page(&rows)), Ok(all));
    into.meta(&page(&[schema()])).unwrap();
    assert_eq!(into.finish(), Ok(all.good));
    let read = SqliteStore::open(&dir.file(), again, &seed()).unwrap();
    let first = rows[0]["id"].as_str().unwrap();
    assert!(read.get(first).unwrap().is_some());
    drop(read);
    let found = || {
        let key = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
        signed_in(&dir.file(), key, &seed(), "u1").unwrap()
    };
    assert_eq!(found(), SignedIn::Unbound);
    // The app opened it for use: what's written from now on is never moved over.
    let key = LocalKey::from_stored(&to_base64(&[9; 32])).unwrap();
    let used = SqliteStore::open(&dir.file(), key, &seed()).unwrap();
    used.in_use().unwrap();
    drop(used);
    assert_eq!(found(), SignedIn::InUse);
}

#[test]
fn a_local_profiles_master_key_is_bound_to_the_device() {
    let dir = Dir::new("local");
    let master = Xor(9).array::<32>();
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    into.bind_local("u1", &master, Some("{\"slot\":1}"))
        .unwrap();
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    let meta = |k: &str| store.get_meta(k).unwrap().unwrap();
    let opened = ensydo_kernel::account::open_binding(
        &meta("sealedMasterKey"),
        &meta("sessionKeyCopy"),
        "u1",
    );
    assert_eq!(opened.unwrap().as_slice(), master);
    assert_eq!(meta("localRecovery"), "{\"slot\":1}");
}

/// The storage key's rules (`Keyring.keepWith`), as the security review asked for them.
#[test]
fn the_master_keys_copy_decides_about_a_plain_storage_key() {
    let mut rng = Xor(21);
    let (ours, other) = (rng.array::<32>(), rng.array::<32>());
    let (master, wrong) = (rng.array::<32>(), rng.array::<32>());
    let copy = seal_key(&mut rng, &master, &ours, "local:ensydo-u1").unwrap();
    let copy = serde_json::to_string(&copy).unwrap();
    let (ours, other) = (to_base64(&ours), to_base64(&other));
    let choose = |stored: Option<&str>, wrapped, copy: Option<&str>, master: Option<&[u8]>| {
        storage_key(OldKey {
            stored,
            wrapped,
            copy,
            master,
            db: DB,
        })
    };
    let using = |k: &str, confirmed| KeyChoice::Use {
        key: Zeroizing::new(k.to_owned()),
        confirmed,
    };
    let uses = |k: &str| using(k, true);
    let (copy, master, wrong) = (Some(copy.as_str()), Some(&master[..]), Some(&wrong[..]));

    // Plain: the same as the copy; another (planted); one that can't be checked; no copy.
    assert_eq!(choose(Some(&ours), false, copy, master), uses(&ours));
    assert_eq!(choose(Some(&other), false, copy, master), uses(&ours));
    assert_eq!(
        choose(Some(&ours), false, copy, None),
        KeyChoice::NeedsMaster
    );
    assert_eq!(
        choose(Some(&ours), false, copy, wrong),
        KeyChoice::NeedsMaster
    );
    assert_eq!(
        choose(Some(&ours), false, Some("{}"), master),
        KeyChoice::NeedsMaster
    );
    assert_eq!(choose(Some(&ours), false, None, None), using(&ours, false));
    // Out of the Keystore: ours, unless the copy holds another.
    assert_eq!(choose(Some(&ours), true, copy, master), uses(&ours));
    assert_eq!(choose(Some(&ours), true, copy, None), using(&ours, false));
    assert_eq!(
        choose(Some(&other), true, copy, master),
        KeyChoice::Mismatch
    );
    // The Keystore lost it: the copy opens it, or nothing does.
    assert_eq!(choose(None, true, copy, master), uses(&ours));
    assert_eq!(choose(None, true, copy, None), KeyChoice::NeedsMaster);
    assert_eq!(choose(None, true, None, None), KeyChoice::Lost);
    assert_eq!(choose(None, false, None, None), KeyChoice::New);
    // A copy bound to another database isn't this one's.
    let elsewhere = OldKey {
        stored: None,
        wrapped: true,
        copy,
        master,
        db: "ensydo-u2",
    };
    assert_eq!(storage_key(elsewhere), KeyChoice::NeedsMaster);
}

#[test]
fn small_values_open_only_in_their_place() {
    let dir = Dir::new("values");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    let mut rng = Xor(1);
    let text = key()
        .seal_string(&mut rng, "localStorage", "ensydo:me-private", "hi")
        .unwrap();
    let row = key()
        .seal_bytes(&mut rng, "drafts", "new", br#"{"draft":"x"}"#)
        .unwrap();
    let open = |id: &str| into.open_text("localStorage", id, &text);
    assert_eq!(open("ensydo:me-private").unwrap().as_str(), "hi");
    assert!(open("ensydo:other").is_none());
    let plain = into.open_text("localStorage", "a", "from before").unwrap();
    assert_eq!(plain.as_str(), "from before");
    let draft = into.open_json("drafts", "new", &row).unwrap();
    assert_eq!(draft.as_str(), r#"{"draft":"x"}"#);
    assert!(into.open_json("drafts", "other", &row).is_none());
}

/// The engine removes the records of a store that doesn't say which schema they have. So one
/// moved without it is refused, and one with it keeps them when the engine opens it.
#[test]
fn records_whose_schema_doesnt_open_are_refused_and_with_it_the_engine_keeps_them() {
    let lost = json!({ "key": "payloadSchema", "value": "lk1:AAAA" });
    for (name, meta, moves) in [("lost", lost, false), ("known", schema(), true)] {
        let dir = Dir::new(&format!("schema-{name}"));
        let rows = [plain("a", "one"), plain("b", "two")];
        let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
        into.records(&page(&rows)).unwrap();
        into.meta(&page(&[meta])).unwrap();
        into.check_records(&page(&rows)).unwrap();
        assert_eq!(into.finish().is_ok(), moves, "{name}");
        if !moves {
            continue;
        }
        let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
        let options = Options {
            user_id: "u1".into(),
            master_key: None,
            history_hold_ms: None,
            via: None,
        };
        let mut opened = std::pin::pin!(SyncEngine::create(store, Offline, Quiet, options));
        let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
        // Nothing in it waits: the store answers at once, and no server is asked.
        let std::task::Poll::Ready(engine) = opened.as_mut().poll(&mut cx) else {
            panic!("the engine waits for something");
        };
        drop(engine.unwrap());
        let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
        for id in ["a", "b"] {
            assert!(store.get(id).unwrap().is_some(), "{id} is still there");
        }
    }
}

struct Offline;

impl FileTransport for Offline {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        Err(TransportError::Other("offline".into()))
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}

impl Transport for Offline {
    async fn pull(
        &self,
        _: &[(String, u64)],
        _: Option<&str>,
        _: &[String],
    ) -> Result<PullResponse, TransportError> {
        Err(TransportError::Other("offline".into()))
    }
    async fn push(&self, _: &PushRequest) -> Result<PushResponse, TransportError> {
        Err(TransportError::Other("offline".into()))
    }
    async fn forget(&self, _: &ForgetRequest) -> Option<Result<ForgetResponse, TransportError>> {
        None
    }
    type Files = Self;
    fn files(&self) -> Option<&Self> {
        None
    }
}

struct Quiet;

impl Shell for Quiet {
    fn wall(&self) -> i64 {
        1_700_000_000_000
    }
    fn fill_random(&self, dest: &mut [u8]) {
        Xor(9).fill(dest);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, _: &str) {}
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        Ok(())
    }
    async fn pause_for_page(&self) {}
}

/// Every note of a finished store: its ID, and the digest in base64.
fn notes(file: &str) -> Vec<(String, String)> {
    let db = rusqlite::Connection::open(file).unwrap();
    let mut query = db
        .prepare("select id, digest from moved_rows order by id")
        .unwrap();
    query
        .query_map([], |row| {
            Ok((row.get(0)?, to_base64(&row.get::<_, Vec<u8>>(1)?)))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn what_was_taken_is_noted_for_a_move_after_an_undo() {
    let dir = Dir::new("notes");
    let into = MoveIn::open(&dir.file(), key(), &seed(), "u1").unwrap();
    let rows = page(&[plain("old", "a"), json!({ "id": "broken" })]);
    into.records(&rows).unwrap();
    into.check_records(&rows).unwrap();
    let metas = [
        schema(),
        json!({ "key": "typedEdits", "value": r#"[{"id":"old","title":"b"}]"# }),
        json!({ "key": "rescued", "value": "no list" }),
    ];
    into.meta(&page(&metas)).unwrap();
    into.bind_local("u1", &Xor(9).array::<32>(), Some("{\"slot\":1}"))
        .unwrap();
    into.took("queue", "q1", "A quick add").unwrap();
    into.finish().unwrap();
    // The next move compares with these, perhaps a later version's: ID and digest may never change.
    let want = [
        (
            "extra\0localRecovery\0",
            "tGPQL5zeEtg4CkxafI56xf6tFbR396VnG5vLP6LZ5jk=",
        ),
        (
            "extra\0queue\0q1",
            "8w8LHGtCmuoNJ/LTfF7iVOa8ZpnWjpEH8Yvmz+rWCpk=",
        ),
        (
            "meta\0typedEdits\0i0kCUA31CjGfAC/24UP+P9I/PUKMrzb5/Jwz9r/CeG0=",
            "i0kCUA31CjGfAC/24UP+P9I/PUKMrzb5/Jwz9r/CeG0=",
        ),
        ("old", "SROLzC5WOizJJ+6ZAZOcd5SoyCc4d0cTRJHv7gE/JLU="),
    ];
    assert_eq!(
        notes(&dir.file()),
        want.map(|(id, digest)| (id.to_owned(), digest.to_owned()))
    );
    let store = SqliteStore::open(&dir.file(), key(), &seed()).unwrap();
    store.clear().unwrap();
    drop(store);
    assert_eq!(notes(&dir.file()), []);
}
