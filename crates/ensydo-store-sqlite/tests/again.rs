//! A second move from the Capacitor app after the first was undone (`moved_in/again.rs`): what
//! either app changed in between is there once, and neither side is written.
#![cfg(test)]
#![expect(
    clippy::disallowed_methods,
    clippy::needless_pass_by_value,
    reason = "the test's files, in a directory of its own, and json!() written where it's used"
)]

use std::cell::RefCell;
use std::path::PathBuf;
use std::pin::pin;
use std::rc::Rc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::task::{Context, Poll, Waker};

use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::hlc::{HlcParts, format_hlc};
use ensydo_kernel::js::canonical_json;
use ensydo_kernel::keys::seal_key;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::{LocalRecord, StorageError};
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_store_sqlite::SqliteStore;
use ensydo_store_sqlite::moved_in::{Binding, Draft, MoveIn, unbind};
use ensydo_types::js::Record;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PurgedRecord, PushRequest, PushResponse,
    SpaceInfo, SpaceKind, SpaceRole,
};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const NOW: f64 = 1_800_000_000_000.0;

fn key() -> LocalKey {
    LocalKey::from_stored(&to_base64(&[3; 32])).unwrap()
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
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ensydo-again-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn file(&self, name: &str) -> String {
        self.0.join(name).to_str().unwrap().to_owned()
    }
    fn native(&self) -> SqliteStore {
        SqliteStore::open(&self.file("native.db"), key(), &seed()).unwrap()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The time `minute` minutes in.
fn at(minute: u64) -> String {
    format_hlc(&HlcParts {
        wall: 1_790_000_000_000 + minute * 60_000,
        counter: 0,
        device: "aaaaaaaaaa".into(),
    })
}

/// A record as the old database has one, its fields all set at `minute`.
fn row(id: &str, kind: &str, seq: u64, dirty: bool, minute: u64, fields: Value) -> Value {
    let payload = json!({ "type": kind, "schema": PAYLOAD_SCHEMA, "t": at(minute), "ts": {},
        "fields": fields });
    json!({ "id": id, "spaceId": "L", "keyId": "L:1", "seq": seq, "dirty": dirty, "rev": 1,
        "payload": payload, "synced": null, "pending": null })
}

fn item(id: &str, seq: u64, dirty: bool, minute: u64, fields: Value) -> Value {
    row(id, "item", seq, dirty, minute, fields)
}

fn with(mut row: Value, name: &str, value: Value) -> Value {
    row[name] = value;
    row
}

fn meta(name: &str, value: &str) -> Value {
    json!({ "key": name, "value": value })
}

fn metas(more: &[Value]) -> String {
    let mut all = vec![meta("payloadSchema", &PAYLOAD_SCHEMA.to_string())];
    all.extend_from_slice(more);
    Value::from(all).to_string()
}

fn fill(into: MoveIn, rows: &[Value], more: &[Value]) -> Result<Done, StorageError> {
    let page = Value::from(rows.to_vec()).to_string();
    into.meta(&metas(more))?;
    into.records(&page)?;
    into.check_records(&page)?;
    let (left_out, apart) = (into.left_out(), into.kept_apart());
    into.finish()?;
    Ok(Done { left_out, apart })
}

#[derive(Debug, PartialEq, Eq)]
struct Done {
    left_out: usize,
    apart: usize,
}

const NOTHING: Done = Done {
    left_out: 0,
    apart: 0,
};

/// The first move: the native app's store from then on.
fn first(dir: &Dir, rows: &[Value], more: &[Value]) {
    let into = MoveIn::open(&dir.file("native.db"), key(), &seed(), "u1").unwrap();
    assert_eq!(fill(into, rows, more), Ok(NOTHING));
}

fn begin(dir: &Dir) -> Result<MoveIn, StorageError> {
    MoveIn::again(
        &dir.file("joined.db"),
        &dir.file("native.db"),
        key(),
        None,
        (&seed(), &seed()),
        "u1",
        NOW,
    )
}

/// The second one, from the old app's data as it is by now.
fn second(dir: &Dir, rows: &[Value], more: &[Value]) -> Result<(SqliteStore, Done), StorageError> {
    let done = fill(begin(dir)?, rows, more)?;
    let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed())?;
    Ok((store, done))
}

/// What the native app writes: the record as `f` makes it.
fn edit(dir: &Dir, id: &str, f: impl Fn(&mut LocalRecord)) {
    let mut change = |r: Option<LocalRecord>, _: &str| {
        let mut r = r.unwrap();
        f(&mut r);
        r.rev += 1;
        Ok(Some(r))
    };
    dir.native().modify(&[id.to_owned()], &mut change).unwrap();
}

/// A field set at `minute`.
fn set(r: &mut LocalRecord, field: &str, value: Value, minute: u64) {
    let p = r.payload.as_mut().unwrap();
    p["fields"][field] = value;
    p["ts"][field] = at(minute).into();
}

fn fields(store: &SqliteStore, id: &str) -> Value {
    let r = store.get(id).unwrap().unwrap();
    r.payload.unwrap()["fields"].clone()
}

fn list(store: &SqliteStore, name: &str) -> Vec<Value> {
    let stored = store.get_meta(name).unwrap();
    stored.map_or_else(Vec::new, |v| serde_json::from_str(&v).unwrap())
}

fn ids(store: &SqliteStore) -> Vec<String> {
    let mut ids: Vec<_> = store.all().unwrap().into_iter().map(|r| r.id).collect();
    ids.sort();
    ids
}

/// Without an account there's no server to say what's newer: `seq` is 0 on both sides.
#[test]
fn what_either_app_changed_or_added_is_there_once() {
    let dir = Dir::new("both");
    let title = |t: &str| json!({ "title": t, "body": "" });
    let was = |id: &str| item(id, 0, true, 0, title(id));
    let taken = [
        was("same"),
        was("old"),
        was("native"),
        was("each"),
        was("gone"),
    ];
    first(&dir, &taken, &[]);
    edit(&dir, "native", |r| set(r, "title", "native now".into(), 5));
    edit(&dir, "each", |r| set(r, "title", "titled".into(), 5));
    let store = dir.native();
    let added = LocalRecord {
        id: "native-new".into(),
        ..store.get("same").unwrap().unwrap()
    };
    let mut put = |_: Option<LocalRecord>, _: &str| Ok(Some(added.clone()));
    store.modify(&["native-new".into()], &mut put).unwrap();
    store.remove(&["gone".into()]).unwrap();
    drop(store);

    let mut each = was("each");
    each["payload"]["fields"]["body"] = "written".into();
    each["payload"]["ts"]["body"] = at(6).into();
    let old = [
        was("same"),
        item("old", 0, true, 7, title("old now")),
        was("native"),
        each,
        was("gone"),
        was("old-new"),
    ];
    let (store, done) = second(&dir, &old, &[]).unwrap();
    // Deleted here and untouched there since: that's known, so it doesn't come back.
    assert_eq!(
        done,
        Done {
            left_out: 1,
            apart: 0
        }
    );
    assert_eq!(
        ids(&store),
        ["each", "native", "native-new", "old", "old-new", "same"]
    );
    assert_eq!(fields(&store, "old")["title"], "old now");
    assert_eq!(fields(&store, "native")["title"], "native now");
    assert_eq!(
        fields(&store, "each"),
        json!({ "title": "titled", "body": "written" })
    );
}

/// A task deleted in the native app that was changed in the old one after: the change counts.
#[test]
fn a_deleted_record_the_old_app_changed_since_comes_back() {
    let dir = Dir::new("changed");
    let was = |t: &str| item("a", 0, true, 0, json!({ "title": t }));
    first(&dir, &[was("one")], &[]);
    dir.native().remove(&["a".into()]).unwrap();
    let (store, done) = second(&dir, &[was("two")], &[]).unwrap();
    assert_eq!(done, NOTHING);
    assert_eq!(fields(&store, "a")["title"], "two");
}

/// A record as an app before this one had it, with nulls for empty values: what the first move
/// stored of it, and noted.
fn moved_before(dir: &Dir, rows: &[Value]) {
    let file = rusqlite::Connection::open(dir.file("native.db")).unwrap();
    for row in rows {
        let id = row["id"].as_str().unwrap();
        let object = |name: &str| row[name].as_object().cloned();
        let of = |name: &str| row[name].as_str().unwrap().to_owned();
        let r = LocalRecord {
            payload: object("payload"),
            synced: object("synced"),
            ..dir.native().get(id).unwrap().unwrap()
        };
        let mut put = |_: Option<LocalRecord>, _: &str| Ok(Some(r.clone()));
        dir.native().modify(&[id.to_owned()], &mut put).unwrap();
        let held = json!([
            of("spaceId"),
            of("keyId"),
            row["seq"],
            row["dirty"],
            row["payload"],
            row["synced"]
        ]);
        let digest = key().seen_digest(id, &canonical_json(&held)).unwrap();
        let noted = file
            .execute(
                "update moved_rows set digest = ? where id = ?",
                rusqlite::params![digest.as_slice(), id],
            )
            .unwrap();
        assert_eq!(noted, 1);
    }
}

/// A task with nulls for empty values, at the server and here.
fn with_nulls(id: &str) -> Value {
    let fields = json!({ "title": id, "body": null, "priority": null });
    let mut r = item(id, 4, false, 1, fields);
    r["payload"]["ts"]["title"] = at(0).into();
    r["synced"] = r["payload"].clone();
    r["synced"].as_object_mut().unwrap().remove("t");
    r
}

/// A null read as the empty value is no change of either app.
#[test]
fn a_null_for_an_empty_value_is_no_change_since_the_last_move() {
    let dir = Dir::new("nulls");
    let all = ["gone", "stays", "old", "native", "purged"].map(with_nulls);
    first(&dir, &all, &[]);
    moved_before(&dir, &all);
    dir.native().remove(&["gone".into()]).unwrap();
    edit(&dir, "native", |r| set(r, "title", "now".into(), 5));

    let mut old = with_nulls("old");
    old["payload"]["fields"]["title"] = "now".into();
    old["payload"]["ts"]["title"] = at(6).into();
    let rows = [
        with_nulls("gone"),
        with_nulls("stays"),
        old,
        with_nulls("native"),
    ];
    let purge = [json!({ "space_id": "L", "id": "purged" })];
    let (store, done) = second(&dir, &rows, &[meta("purges", &text_of(&purge))]).unwrap();
    assert_eq!((done.left_out, done.apart), (1, 0));
    assert!(store.get("gone").unwrap().is_none());
    for (id, title) in [("stays", "stays"), ("old", "now"), ("native", "now")] {
        let fields = fields(&store, id);
        let want = json!({ "title": title, "body": "", "priority": 0 });
        assert_eq!(fields, want, "{id}");
    }
    // Untouched here too: its deletion goes out.
    assert_eq!(list(&store, "purges"), purge);
}

/// The same in a list whose deletion waits to be sent, in either app.
#[test]
fn a_null_for_an_empty_value_does_not_keep_a_deleted_list() {
    for native_deleted in [true, false] {
        let dir = Dir::new(&format!("null-list-{native_deleted}"));
        let all = [with_nulls("a"), with_nulls("b")];
        first(&dir, &all, &[]);
        moved_before(&dir, &all);
        let queue = text_of(&["L".into()]);
        let (store, done) = if native_deleted {
            let native = dir.native();
            native.remove(&["a".into(), "b".into()]).unwrap();
            native.set_meta("spaceDeletes", &queue).unwrap();
            drop(native);
            second(&dir, &all, &[]).unwrap()
        } else {
            second(&dir, &[], &[meta("spaceDeletes", &queue)]).unwrap()
        };
        assert_eq!(done.apart, 0);
        assert_eq!(list(&store, "spaceDeletes"), ["L"], "{native_deleted}");
        assert_eq!(ids(&store).is_empty(), native_deleted);
    }
}

fn text_of(v: &[Value]) -> String {
    Value::from(v.to_vec()).to_string()
}

/// A deletion that waits to be sent would take what the other app changed since along, right after
/// it was sent itself: it gives way. One of something nobody touched goes out.
#[test]
fn an_unsent_deletion_gives_way_to_a_change_of_the_other_app() {
    let dir = Dir::new("unsent");
    let was = |id: &str| item(id, 4, false, 0, json!({ "title": id }));
    let purge = |id: &str| json!({ "space_id": "L", "id": id });
    // Moved, of the version the server had: what changed since goes to the copy.
    let moved = json!({ "space_id": "L", "id": "moved", "base_seq": 4, "copies": ["copy"] });
    // Moved before the server ever had it: nothing says which version the copy has.
    let early = json!({ "space_id": "L", "id": "early", "copies": ["copy"] });
    let base = |id: &str| {
        json!({ "id": id, "spaceId": "L", "seq": 0,
        "payload": was(id)["payload"], "synced": null })
    };
    let native = ["n-changed", "n-same", "moved", "early"];
    let old = ["o-changed", "o-same"];
    let all: Vec<Value> = native.iter().chain(&old).map(|id| was(id)).collect();
    first(&dir, &all, &[]);
    let store = dir.native();
    store.remove(&native.map(str::to_owned)).unwrap();
    let queue = [purge("n-changed"), purge("n-same"), moved, early];
    store.set_meta("purges", &text_of(&queue)).unwrap();
    let bases = text_of(&[base("moved"), base("early")]);
    store.set_meta("moveBases", &bases).unwrap();
    drop(store);
    edit(&dir, "o-changed", |r| set(r, "title", "now".into(), 5));

    let now = |id: &str| item(id, 4, true, 5, json!({ "title": "now" }));
    let rows = [now("n-changed"), was("n-same"), now("moved"), now("early")];
    let queue = text_of(&[purge("o-changed"), purge("o-same")]);
    let (store, done) = second(&dir, &rows, &[meta("purges", &queue)]).unwrap();
    assert_eq!((done.left_out, done.apart), (1, 0));
    for id in ["n-changed", "o-changed", "moved", "early"] {
        assert_eq!(fields(&store, id)["title"], "now", "{id}");
    }
    assert!(store.get("n-same").unwrap().is_none());
    let queued = |name: &str| -> Vec<String> {
        let entries = list(&store, name).into_iter();
        entries.map(|e| e["id"].as_str().unwrap().into()).collect()
    };
    assert_eq!(queued("purges"), ["n-same", "moved", "o-same"]);
    assert_eq!(queued("moveBases"), ["moved"]);
}

/// The same for a whole list: with something changed in it, it's back whole, its key too.
#[test]
fn an_unsent_deletion_of_a_list_gives_way_too() {
    let of = |list: &str, r: Value| with(r, "spaceId", list.into());
    let key_of = |list: &str| {
        let mut r = of("u1", key_row(2, false, "k"));
        r["id"] = format!("key-{list}").into();
        r["payload"]["spaceId"] = list.into();
        r
    };
    let whole = |l: &str| {
        let name = of(l, row(l, "list", 2, false, 0, json!({ "name": l })));
        let task = |n: &str| of(l, item(&format!("{n}-{l}"), 3, false, 0, json!({})));
        [name, key_of(l), task("a"), task("b")]
    };
    let gone = |l: &str| ["", "key-", "a-", "b-"].map(|p| format!("{p}{l}"));
    let keys = |lists: &[&str]| {
        let purge = |l: &&str| json!({ "space_id": "u1", "id": format!("key-{l}") });
        text_of(&lists.iter().map(purge).collect::<Vec<_>>())
    };
    let ids_of = |lists: &[&str]| {
        let mut all: Vec<_> = lists.iter().flat_map(|l| gone(l)).collect();
        all.sort();
        all
    };
    // Deleted in the native app (N…) or the old one (O…), changed in the other or not.
    let dir = Dir::new("unsent-list");
    let lists = ["Nc", "Ns", "Oc", "Os"];
    let cursors = meta("cursors", r#"{"Nc":9,"Ns":9,"Oc":9,"Os":9}"#);
    let all: Vec<Value> = lists.iter().flat_map(|l| whole(l)).collect();
    first(&dir, &all, std::slice::from_ref(&cursors));
    let store = dir.native();
    store.remove(&ids_of(&["Nc", "Ns"])).unwrap();
    store.set_meta("spaceDeletes", r#"["Nc","Ns"]"#).unwrap();
    store.set_meta("purges", &keys(&["Nc", "Ns"])).unwrap();
    store.set_meta("cursors", r#"{"Oc":9,"Os":9}"#).unwrap();
    drop(store);
    edit(&dir, "a-Oc", |r| set(r, "title", "now".into(), 5));

    let mut rows: Vec<Value> = ["Nc", "Ns"].iter().flat_map(|l| whole(l)).collect();
    rows.push(of("Nc", item("new", 0, true, 5, json!({ "title": "new" }))));
    let old = [
        meta("spaceDeletes", r#"["Oc","Os"]"#),
        meta("purges", &keys(&["Oc", "Os"])),
        cursors,
    ];
    let (store, done) = second(&dir, &rows, &old).unwrap();
    assert_eq!((done.left_out, done.apart), (4, 0));
    let mut want = ids_of(&["Nc", "Oc", "Os"]);
    want.push("new".into());
    want.sort();
    assert_eq!(ids(&store), want);
    assert_eq!(list(&store, "spaceDeletes"), [json!("Ns"), json!("Os")]);
    let purges = list(&store, "purges");
    let queued: Vec<&str> = purges.iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(queued, ["key-Ns", "key-Os"]);
    let cursors: Value =
        serde_json::from_str(&store.get_meta("cursors").unwrap().unwrap()).unwrap();
    assert_eq!((&cursors["Nc"], &cursors["Oc"]), (&json!(0), &json!(0)));
}

/// Merging is no copy: a text both sides wrote, joined twice, would hold it twice.
#[test]
fn a_false_alarm_changes_nothing() {
    let dir = Dir::new("alarm");
    let base = json!({ "type": "item", "fields": { "body": "x" } });
    let was = with(
        item("a", 4, true, 0, json!({ "title": "t", "body": "x" })),
        "synced",
        base,
    );
    first(&dir, std::slice::from_ref(&was), &[]);
    edit(&dir, "a", |r| set(r, "body", "x\nfrom native".into(), 5));
    let mut old = was;
    old["payload"]["fields"]["body"] = "x\nfrom old".into();
    old["payload"]["ts"]["body"] = at(6).into();
    let rows = [old];
    let (store, done) = second(&dir, &rows, &[]).unwrap();
    assert_eq!(done, NOTHING);
    let text = fields(&store, "a")["body"].clone();
    assert_eq!(text, "x\nfrom native\nfrom old");
    let joined = store.get("a").unwrap();
    drop(store);

    // The joined store is the native app's now, and the old data hasn't changed since.
    std::fs::rename(dir.file("joined.db"), dir.file("native.db")).unwrap();
    let (store, _) = second(&dir, &rows, &[]).unwrap();
    assert_eq!(store.get("a").unwrap(), joined);
}

/// Where nothing says what a text was before, the later one stays and the other is kept apart.
#[test]
fn a_text_that_cant_be_joined_is_kept_apart() {
    let dir = Dir::new("apart");
    let was =
        |body: &str, minute| item("a", 0, true, minute, json!({ "title": "t", "body": body }));
    first(&dir, &[was("both", 0)], &[]);
    edit(&dir, "a", |r| set(r, "body", "both\nnative's".into(), 5));
    let (store, done) = second(&dir, &[was("both\nold's", 6)], &[]).unwrap();
    assert_eq!(
        done,
        Done {
            left_out: 0,
            apart: 1
        }
    );
    assert_eq!(fields(&store, "a")["body"], "both\nold's");
    let kept = list(&store, "rescued");
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["payload"]["fields"]["body"], "both\nnative's");
    assert_eq!(kept[0]["at"], json!(1_800_000_000_000_u64));
}

/// A clock that was far ahead makes the text nobody touched look newer than the changed one: the
/// changed one stays (`only_changed`).
#[test]
fn a_text_nobody_touched_doesnt_win_by_a_wrong_clock() {
    let dir = Dir::new("clock");
    let (body, done, kept) = beside_a_wrong_clock(&dir, None);
    assert_eq!(done, NOTHING);
    assert_eq!(body, "x\nmine");
    assert_eq!(kept, Vec::<Value>::new());
}

/// When what the server has is itself from that clock, the changed text looks like an old version
/// sent again, and the merge leaves it out.
#[test]
fn a_text_lost_to_a_wrong_clock_is_kept_apart() {
    let dir = Dir::new("clock-base");
    let (body, done, kept) = beside_a_wrong_clock(&dir, Some(9_000));
    assert_eq!(
        done,
        Done {
            left_out: 0,
            apart: 1
        }
    );
    assert_eq!(body, "x");
    assert_eq!(kept[0]["payload"]["fields"]["body"], "x\nmine");
}

/// "x", changed to "x\nmine" by the native app, while the old one has it unchanged from a clock
/// far ahead; `base`: when what the server has was written.
fn beside_a_wrong_clock(dir: &Dir, base: Option<u64>) -> (Value, Done, Vec<Value>) {
    let mut synced = json!({ "type": "item", "fields": { "body": "x" } });
    if let Some(minute) = base {
        synced["t"] = at(minute).into();
    }
    let was = |seq, minute| {
        let r = item(
            "a",
            seq,
            false,
            minute,
            json!({ "title": "t", "body": "x" }),
        );
        with(r, "synced", synced.clone())
    };
    first(dir, &[was(4, 0)], &[]);
    edit(dir, "a", |r| {
        set(r, "body", "x\nmine".into(), 5);
        r.dirty = true;
    });
    let (store, done) = second(dir, &[was(5, 9_000)], &[]).unwrap();
    let kept = list(&store, "rescued");
    (fields(&store, "a")["body"].clone(), done, kept)
}

/// A list's description isn't something the app keeps apart: both texts stay in it.
#[test]
fn both_descriptions_of_a_list_stay_in_it() {
    let dir = Dir::new("description");
    let was =
        |text: &str, minute| row("L", "list", 0, true, minute, json!({ "description": text }));
    first(&dir, &[was("one", 0)], &[]);
    edit(&dir, "L", |r| set(r, "description", "native's".into(), 5));
    let (store, done) = second(&dir, &[was("old's", 6)], &[]).unwrap();
    assert_eq!(done, NOTHING);
    assert_eq!(fields(&store, "L")["description"], "native's\nold's");
}

/// The side that saw more of the server's stands for it; what the other hadn't sent goes on top.
#[test]
fn unsent_changes_go_on_top_of_the_later_server_version() {
    let dir = Dir::new("seq");
    let r = |id: &str, seq, dirty, t: &str, m| item(id, seq, dirty, m, json!({ "title": t }));
    first(
        &dir,
        &[r("a", 3, false, "was", 0), r("b", 3, false, "was", 0)],
        &[],
    );
    edit(&dir, "a", |r| {
        set(r, "note", "native's".into(), 5);
        r.dirty = true;
    });
    edit(&dir, "b", |r| {
        set(r, "title", "seen at 8".into(), 9);
        r.seq = 8;
    });
    let old = [
        r("a", 7, false, "seen at 7", 6),
        r("b", 5, false, "seen at 5", 20),
    ];
    let (store, _) = second(&dir, &old, &[]).unwrap();
    let a = store.get("a").unwrap().unwrap();
    assert_eq!((a.seq, a.dirty), (7, true));
    assert_eq!(
        fields(&store, "a"),
        json!({ "title": "seen at 7", "note": "native's" })
    );
    // Nothing unsent in the older one: the server's own later version is the record.
    let b = store.get("b").unwrap().unwrap();
    assert_eq!((b.seq, b.dirty), (8, false));
    assert_eq!(fields(&store, "b")["title"], "seen at 8");
}

/// On other server data, `seq` says nothing, and the engine has to start over.
#[test]
fn another_epoch_starts_over() {
    let dir = Dir::new("epoch");
    let r = |seq, t: &str, m| item("a", seq, false, m, json!({ "title": t }));
    first(&dir, &[r(9, "was", 0)], &[meta("syncEpoch", "one")]);
    edit(&dir, "a", |r| {
        set(r, "title", "later".into(), 9);
        r.seq = 10;
    });
    let (store, _) = second(&dir, &[r(2, "was then", 5)], &[meta("syncEpoch", "two")]).unwrap();
    assert_eq!(fields(&store, "a")["title"], "later");
    assert!(store.get("a").unwrap().unwrap().dirty);
    let epoch = store.get_meta("syncEpoch").unwrap().unwrap();
    assert!(!["", "one", "two"].contains(&epoch.as_str()));
}

fn key_row(seq: u64, dirty: bool, key: &str) -> Value {
    let mut r = row("k", "key", seq, dirty, 0, json!({}));
    r["payload"] = json!({ "type": "key", "schema": PAYLOAD_SCHEMA, "t": at(0), "key": key });
    r
}

#[test]
fn a_different_key_never_takes_the_place_of_the_one_in_use() {
    // The native app's, the old one's, and which one stays.
    let cases = [
        ((5, false), (0, true), Some("native")),
        ((0, true), (5, false), Some("old")),
        ((5, false), (6, false), None),
        ((0, true), (0, true), None),
    ];
    for (i, (native, old, want)) in cases.into_iter().enumerate() {
        let dir = Dir::new(&format!("key-{i}"));
        first(&dir, &[key_row(native.0, native.1, "native")], &[]);
        let joined = second(&dir, &[key_row(old.0, old.1, "old")], &[]);
        let stays = joined.map(|(s, _)| s.get("k").unwrap().unwrap().payload.unwrap());
        assert_eq!(
            stays.ok().as_ref().and_then(|p| p["key"].as_str()),
            want,
            "{native:?} {old:?}"
        );
    }
}

#[test]
fn a_binding_to_another_master_key_is_not_taken() {
    let mut rng = Xor(5);
    let (session, one, two) = (rng.array::<32>(), rng.array::<32>(), rng.array::<32>());
    let copy = to_base64(&session);
    let mut sealed = |master: &[u8; 32]| {
        let sealed = seal_key(&mut rng, &session, master, "device:u1").unwrap();
        serde_json::to_string(&sealed).unwrap()
    };
    let (native, same, other) = (sealed(&one), sealed(&one), sealed(&two));
    let cases = [
        (same.as_str(), Binding::Old, Some(same.as_str())),
        (other.as_str(), Binding::Differ, None),
        ("{}", Binding::Native, Some(native.as_str())),
    ];
    for (i, (old, want, stored)) in cases.into_iter().enumerate() {
        let dir = Dir::new(&format!("binding-{i}"));
        first(&dir, &[], &[]);
        let store = dir.native();
        store.set_meta("sealedMasterKey", &native).unwrap();
        store.set_meta("sessionKeyCopy", &copy).unwrap();
        drop(store);
        let into = begin(&dir).unwrap();
        assert_eq!(into.bind_again("u1", old, &copy), Ok(want));
        assert_eq!(into.same_master("u1", &one), Ok(true));
        assert_eq!(into.same_master("u1", &two), Ok(false));
        fill(into, &[], &[]).unwrap();
        let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed()).unwrap();
        let found = store.get_meta("sealedMasterKey").unwrap();
        assert_eq!(found.as_deref(), stored, "{want:?}");
    }
}

#[test]
fn what_waits_to_be_done_is_joined_and_done_once() {
    let dir = Dir::new("queues");
    let purge = |id: &str, copies: &[&str]| json!({ "space_id": "L", "id": id, "copies": copies });
    let list = |v: &[Value]| Value::from(v.to_vec()).to_string();
    let kept = |at: u64, copies: &[&str]| {
        json!({ "id": "k", "spaceId": "L", "keyId": "L:1", "payload": { "type": "item" },
            "synced": null, "at": at, "partial": true, "copies": copies })
    };
    first(
        &dir,
        &[],
        &[
            meta(
                "purges",
                &list(&[purge("done", &[]), purge("both", &["a"])]),
            ),
            meta("cursors", r#"{"L":5,"N":5}"#),
            meta("clock", &at(3)),
            meta("trashMarks", "1"),
            meta("sharesTag", "s"),
            meta("typedEdits", r#"[["taken"]]"#),
        ],
    );
    let store = dir.native();
    // This app sent one and typed the text in; it has queued one of its own.
    let now = list(&[purge("both", &["a", "n"]), purge("native", &[])]);
    store.set_meta("purges", &now).unwrap();
    store.set_meta("typedEdits", "[]").unwrap();
    store
        .set_meta("rescued", &list(&[kept(1, &["a", "n"])]))
        .unwrap();
    store.set_meta("cursors", r#"{"L":9,"N":9}"#).unwrap();
    store.set_meta("clock", &at(8)).unwrap();
    store.set_meta("trashMarks", "2").unwrap();
    drop(store);
    let old = [
        meta(
            "purges",
            &list(&[
                purge("done", &[]),
                purge("both", &["a", "o"]),
                purge("old", &[]),
            ]),
        ),
        meta("rescued", &list(&[kept(2, &["a", "o"])])),
        meta("cursors", r#"{"L":7,"O":7}"#),
        meta("clock", &at(6)),
        meta("trashMarks", "1"),
        meta("sharesTag", "s"),
        meta("typedEdits", r#"[["taken"],["new"]]"#),
    ];
    let (store, _) = second(&dir, &[], &old).unwrap();
    let purges = self::list(&store, "purges");
    let queued: Vec<&str> = purges.iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(queued, ["both", "native", "old"]);
    assert_eq!(purges[0]["copies"], json!(["a", "n", "o"]));
    // The same change, kept on both sides.
    assert_eq!(self::list(&store, "rescued"), [kept(1, &["a", "n", "o"])]);
    assert_eq!(self::list(&store, "typedEdits"), [json!(["new"])]);
    let get = |k: &str| store.get_meta(k).unwrap();
    // As far as both are, from the start where one never was, and every list still named.
    assert_eq!(get("cursors").unwrap(), r#"{"L":7,"N":0,"O":0}"#);
    assert_eq!(get("clock").unwrap(), at(8));
    assert_eq!((get("trashMarks"), get("sharesTag")), (None, None));
}

#[test]
fn work_that_doesnt_open_stops_it() {
    let dir = Dir::new("work");
    first(&dir, &[], &[]);
    let into = begin(&dir).unwrap();
    assert!(into.meta(&metas(&[meta("purges", "lk1:AAAA")])).is_err());
    // A list that isn't one.
    drop(into);
    let dir = Dir::new("work-list");
    first(&dir, &[], &[]);
    assert!(second(&dir, &[], &[meta("purges", "{}")]).is_err());
}

/// The old app's row that can't be read now is still the native app's record.
#[test]
fn a_row_that_doesnt_open_any_more_stays_as_this_app_has_it() {
    let dir = Dir::new("unreadable");
    let was = item("a", 3, false, 0, json!({ "title": "t" }));
    first(
        &dir,
        std::slice::from_ref(&was),
        &[meta("cursors", r#"{"L":3}"#)],
    );
    let broken = json!({ "id": "a", "ct": { "$b": "AAAA" } });
    let at_7 = [meta("cursors", r#"{"L":7}"#)];
    let (store, _) = second(&dir, &[broken], &at_7).unwrap();
    assert_eq!(fields(&store, "a")["title"], "t");
    assert_eq!(store.get_meta("cursors").unwrap().unwrap(), r#"{"L":0}"#);
    drop(store);
    // And known again once it opens: it isn't new then.
    std::fs::rename(dir.file("joined.db"), dir.file("native.db")).unwrap();
    dir.native().remove(&["a".into()]).unwrap();
    let (_, done) = second(&dir, &[was], &at_7).unwrap();
    assert_eq!(done.left_out, 1);
}

#[test]
fn neither_side_is_written_and_a_second_read_must_say_the_same() {
    let dir = Dir::new("sources");
    let was = |t: &str| item("a", 0, true, 0, json!({ "title": t }));
    first(&dir, &[was("one")], &[]);
    edit(&dir, "a", |r| set(r, "title", "native".into(), 5));
    drop(begin(&dir).unwrap()); // (Its journal is folded in once.)
    std::fs::remove_file(dir.file("joined.db")).unwrap();
    let before = std::fs::read(dir.file("native.db")).unwrap();

    let into = begin(&dir).unwrap();
    into.meta(&metas(&[])).unwrap();
    let page = |t: &str| Value::from(vec![was(t)]).to_string();
    into.records(&page("two")).unwrap();
    // Changed between the two reads.
    assert!(into.check_records(&page("three")).is_err());
    drop(into);
    assert_eq!(std::fs::read(dir.file("native.db")).unwrap(), before);

    // Records before the meta values, somebody else's store, and none at all.
    std::fs::remove_file(dir.file("joined.db")).unwrap();
    assert!(begin(&dir).unwrap().records(&page("two")).is_err());
    std::fs::remove_file(dir.file("joined.db")).unwrap();
    dir.native().set_meta("storeOwner", "u2").unwrap();
    assert!(begin(&dir).is_err());
}

/// What the server answers, and what it was sent.
struct Server {
    answer: PullResponse,
    pushed: Rc<RefCell<Vec<PushRequest>>>,
}

impl FileTransport for Server {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        Err(TransportError::Other("no files".into()))
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}

impl Transport for Server {
    async fn pull(
        &self,
        _: &[(String, u64)],
        _: Option<&str>,
        _: &[String],
    ) -> Result<PullResponse, TransportError> {
        Ok(self.answer.clone())
    }
    async fn push(&self, sent: &PushRequest) -> Result<PushResponse, TransportError> {
        self.pushed.borrow_mut().push(sent.clone());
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
        1_800_000_000_000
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

fn run<F: Future>(f: F) -> F::Output {
    let mut f = pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    for _ in 0..1_000_000 {
        if let Poll::Ready(o) = f.as_mut().poll(&mut cx) {
            return o;
        }
    }
    panic!("never finished")
}

/// One app saw a task or a whole list go, the other still has it: the server says so again, and
/// nothing of it is sent there anew.
#[test]
fn what_was_deleted_on_the_server_goes_and_isnt_sent_again() {
    let dir = Dir::new("deleted");
    let personal = |r: Value| with(with(r, "spaceId", "u1".into()), "keyId", "master".into());
    let task = |id: &str| item(id, 3, false, 0, json!({ "title": id }));
    let was = [
        personal(task("purged")),
        personal(task("stays")),
        row("L", "list", 3, false, 0, json!({ "name": "Shared once" })),
        task("in-list"),
    ];
    let far = |n: u64| meta("cursors", &json!({ "u1": n, "L": n }).to_string());
    first(&dir, &was, &[far(3), meta("syncEpoch", "e")]);
    // The native app saw them go; the old one, changed otherwise, still has them.
    let store = dir.native();
    let gone = ["purged", "L", "in-list"].map(str::to_owned);
    store.remove(&gone).unwrap();
    store.set_meta("cursors", r#"{"u1":9}"#).unwrap();
    drop(store);
    let old: Vec<Value> = was.into_iter().map(|r| with(r, "seq", 4.into())).collect();
    let (store, done) = second(&dir, &old, &[far(5), meta("syncEpoch", "e")]).unwrap();
    assert_eq!((done, ids(&store).len()), (NOTHING, 4));

    let answer = PullResponse {
        pushed: Vec::new(),
        cursors: Record([("u1".to_owned(), 9)].into_iter().collect()),
        spaces: vec![SpaceInfo {
            id: "u1".into(),
            kind: SpaceKind::Personal,
            role: SpaceRole::Owner,
            members: 1,
            members_tag: None,
            owner: None,
            rekey: None,
            deleted: None,
            pending_ready: None,
            resend: None,
            link: None,
            inbox: None,
        }],
        records: vec![],
        purged: vec![PurgedRecord {
            space_id: "u1".into(),
            id: "purged".into(),
            seq: 8,
        }],
        more: false,
        epoch: Some("e".into()),
        restart: None,
        shares: None,
        identity: None,
        trash: Some(true),
    };
    let pushed = Rc::new(RefCell::new(Vec::new()));
    let server = Server {
        answer,
        pushed: Rc::clone(&pushed),
    };
    let options = Options {
        user_id: "u1".into(),
        master_key: Some(Zeroizing::new([7; 32])),
        history_hold_ms: None,
        via: None,
    };
    let engine = run(SyncEngine::create(store, server, Quiet, options)).unwrap();
    let _ = run(engine.sync());
    drop(engine);
    let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed()).unwrap();
    assert_eq!(ids(&store).iter().filter(|id| gone.contains(id)).count(), 0);
    assert!(store.get("stays").unwrap().is_some());
    let sent = pushed.borrow();
    let again = sent.iter().flat_map(|p| &p.records);
    assert_eq!(again.filter(|r| gone.contains(&r.id)).count(), 0);
}

/// Texts still being written: one the last move took isn't taken again, also when this app has sent
/// it since; one changed on both sides stays as this app has it, and the caller counts the other.
#[test]
fn a_draft_is_taken_once_and_never_over_another() {
    let dir = Dir::new("drafts");
    let texts = ["same", "sent", "old", "both", "native"];
    let into = MoveIn::open(&dir.file("native.db"), key(), &seed(), "u1").unwrap();
    into.meta(&metas(&[])).unwrap();
    for id in texts {
        assert_eq!(into.draft(id, "first"), Ok(Draft::Taken));
    }
    assert_eq!(into.had_before("queue", "q", "a task"), Ok(false));
    into.took("queue", "q", "a task").unwrap();
    into.finish().unwrap();
    let native = dir.native();
    native.set_meta("sent", "").unwrap();
    native.set_meta("both", "native now").unwrap();
    native.set_meta("native", "native now").unwrap();
    drop(native);

    // What is asked last, after the records.
    let into = begin(&dir).unwrap();
    into.meta(&metas(&[])).unwrap();
    let page = json!([item("a", 0, true, 0, json!({ "title": "A" }))]).to_string();
    into.records(&page).unwrap();
    into.check_records(&page).unwrap();
    assert_eq!(into.draft("same", "first"), Ok(Draft::Had));
    assert_eq!(into.draft("sent", "first"), Ok(Draft::Had));
    assert_eq!(into.draft("old", "old now"), Ok(Draft::Taken));
    assert_eq!(into.draft("both", "old now"), Ok(Draft::Other));
    assert_eq!(into.draft("native", "first"), Ok(Draft::Had));
    assert_eq!(into.draft("new", "new"), Ok(Draft::Taken));
    assert_eq!(into.had_before("queue", "q", "a task"), Ok(true));
    assert_eq!(into.had_before("queue", "q", "another"), Ok(false));
    into.took("queue", "q", "another").unwrap();
    assert_eq!(into.had_before("queue", "left", "stays there"), Ok(false));
    assert_eq!(into.had_before("shared", "q", "a task"), Ok(false));
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed()).unwrap();
    let is = |name: &str| store.get_meta(name).unwrap().filter(|v| !v.is_empty());
    assert_eq!(is("same").as_deref(), Some("first"));
    assert_eq!(is("sent"), None);
    assert_eq!(is("old").as_deref(), Some("old now"));
    assert_eq!(is("both").as_deref(), Some("native now"));
    assert_eq!(is("native").as_deref(), Some("native now"));
    assert_eq!(is("new").as_deref(), Some("new"));
    drop(store);

    // A third move still knows what the first one took and the second didn't see.
    std::fs::rename(dir.file("joined.db"), dir.file("native.db")).unwrap();
    let into = begin(&dir).unwrap();
    into.meta(&metas(&[])).unwrap();
    assert_eq!(into.draft("same", "first"), Ok(Draft::Had));
    assert_eq!(into.had_before("queue", "q", "another"), Ok(true));
    // What stayed behind wasn't noted as taken: it's told again.
    assert_eq!(into.draft("both", "old now"), Ok(Draft::Other));
    assert_eq!(into.had_before("queue", "left", "stays there"), Ok(false));
}

/// A local profile's recovery key made last is the one that counts: the old app's if it's another
/// than the last move took, else this app's.
#[test]
fn the_recovery_slot_made_last_stays() {
    for (old, native, stays) in [
        (Some("s1"), None, "s1"),
        (Some("s1"), Some("n"), "n"),
        (Some("s2"), None, "s2"),
        (Some("s2"), Some("n"), "s2"),
        (None, Some("n"), "n"),
        (None, None, "s1"),
    ] {
        let dir = Dir::new("slot");
        let into = MoveIn::open(&dir.file("native.db"), key(), &seed(), "u1").unwrap();
        into.meta(&metas(&[])).unwrap();
        into.bind_local("u1", &[5; 32], Some("s1")).unwrap();
        into.finish().unwrap();
        if let Some(slot) = native {
            dir.native().set_meta("localRecovery", slot).unwrap();
        }
        let into = begin(&dir).unwrap();
        into.meta(&metas(&[])).unwrap();
        into.bind_local("u1", &[5; 32], old).unwrap();
        into.finish().unwrap();
        let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed()).unwrap();
        let slot = store.get_meta("localRecovery").unwrap();
        assert_eq!(slot.as_deref(), Some(stays), "{old:?} {native:?}");
    }
    // None here yet: the old app's comes, whether it was taken before or not.
    let dir = Dir::new("slot");
    first(&dir, &[], &[]);
    let into = begin(&dir).unwrap();
    into.meta(&metas(&[])).unwrap();
    into.bind_local("u1", &[5; 32], Some("s1")).unwrap();
    into.finish().unwrap();
    let store = SqliteStore::open(&dir.file("joined.db"), key(), &seed()).unwrap();
    let slot = store.get_meta("localRecovery").unwrap();
    assert_eq!(slot.as_deref(), Some("s1"));
}

/// Signed out in the old app after an undo: the store stays whole, but opens only after a log-in.
#[test]
fn an_unbound_store_keeps_its_records() {
    let dir = Dir::new("unbound");
    first(&dir, &[item("a", 0, true, 0, json!({ "title": "A" }))], &[]);
    let store = dir.native();
    store.set_meta("sealedMasterKey", "sealed").unwrap();
    store.set_meta("sessionKeyCopy", "copy").unwrap();
    drop(store);
    unbind(&dir.file("native.db"), key(), &seed()).unwrap();
    let store = SqliteStore::open(&dir.file("native.db"), key(), &seed()).unwrap();
    for name in ["sealedMasterKey", "sessionKeyCopy"] {
        assert_eq!(
            store.get_meta(name).unwrap().filter(|v| !v.is_empty()),
            None
        );
    }
    assert!(store.get("a").unwrap().is_some_and(|r| r.dirty));
}
