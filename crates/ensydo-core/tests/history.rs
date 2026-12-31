//! History's writes (`features::history`, mRBdsDZS) on a core whose engine a [`World`] answers
//! like a store: the Trash's Delete forever of tasks and lists, and what the Trash shows of
//! who may delete what for good.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::batch::Event as BatchEvent;
use ensydo_core::features::files::Event as FilesEvent;
use ensydo_core::features::history::Event as HistoryEvent;
use ensydo_core::features::lists::Event as ListsEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;

/// The shell: a store answering every storage request at once, a server answering who's in a
/// list, and the notifications.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    /// What `GET /spaces/<list>/members` answers (`null`: it fails).
    members: Value,
    /// The lists whose people were asked for, in order.
    asked: Vec<String>,
    /// What was asked about files, in order.
    files_asked: Vec<String>,
}

impl World {
    /// A core over `records`, each list with its key, the settings as `reminder` says, the
    /// engine open as `me` and the screens started (when `start`).
    fn new(
        me: &str,
        now: i64,
        records: &[LocalRecord],
        reminder: &Value,
        start: Option<&Value>,
        spaces: &Value,
    ) -> Self {
        let id_key = derive_id_key(&MASTER).unwrap();
        let mut store: BTreeMap<String, LocalRecord> =
            records.iter().map(|r| (r.id.clone(), r.clone())).collect();
        let stored = |id: String, payload: Value| LocalRecord {
            id,
            space_id: me.into(),
            key_id: "master".into(),
            payload: payload.as_object().cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        for r in records {
            let is_list = r.payload.as_ref().is_some_and(|p| p["type"] == "list");
            if is_list {
                let id = record_ids::key(id_key.as_slice(), &r.id, 1).unwrap();
                let key = json!({
                    "type": "key", "schema": 4, "spaceId": r.id, "version": 1,
                    "key": to_base64(&[7; 32]), "t": "00000000100aadev1",
                });
                store.insert(id.clone(), stored(id, key));
            }
        }
        if *reminder != json!("unset") {
            let id = record_ids::settings(id_key.as_slice()).unwrap();
            let settings = json!({
                "type": "settings", "schema": 4, "t": "00000000100aadev1",
                "fields": { "defaultReminder": reminder },
            });
            store.insert(id.clone(), stored(id, settings));
        }
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records: store,
            // This schema and keyed ids already: nothing to start over or move.
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
                ("spaces".into(), spaces.to_string()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            now,
            members: json!({ "members": [], "invited": [] }),
            asked: Vec::new(),
            files_asked: Vec::new(),
        };
        w.event(Event::Sync(SyncEvent::Open {
            now,
            user_id: me.into(),
            before_merge: false,
        }));
        w.settle();
        if let Some(language) = start {
            w.start(me, language);
        }
        w.notes.clear();
        w
    }

    /// Starts the screens, which read who's in the lists that need it.
    fn start(&mut self, me: &str, language: &Value) {
        self.event(Event::Screens(ScreensEvent::Start {
            now: self.now,
            zone: language["zone"].as_str().unwrap().into(),
            me: Some(me.into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: serde_json::from_value::<Language>(language["language"].clone()).unwrap(),
            week_starts_on: None,
            server: None,
        }));
        self.settle();
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, _) => {}
            }
        }
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
    }

    fn settle(&mut self) {
        self.settle_from(false);
    }

    /// Answers what's asked, the first asked first; or, `last_first`, the last asked first.
    fn settle_from(&mut self, last_first: bool) {
        while !self.open.is_empty() {
            self.settle_one(last_first);
        }
    }

    /// Answers one thing that's asked.
    fn settle_one(&mut self, last_first: bool) {
        let r = if last_first {
            self.open.pop().unwrap()
        } else {
            self.open.remove(0)
        };
        let answer = match &r.effect {
            Effect::Storage(op) => self.store(op),
            Effect::Server(op) => self.serve(op),
            other => panic!("not a storage request: {other:?}"),
        };
        let requests = self
            .core
            .resolve_at(r.id.unwrap(), self.now, answer)
            .unwrap();
        self.take(requests);
    }

    /// The server: who's in a list, nothing else.
    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { method, path, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        if path.contains("/files/") {
            self.files_asked.push(format!("{method:?} {path}"));
            return Answer::Response {
                status: 200,
                body: br#"{"missing":[]}"#.to_vec(),
            };
        }
        let list = path
            .strip_suffix("/members")
            .and_then(|p| p.rsplit('/').next())
            .unwrap_or_else(|| panic!("not asked here: {path}"));
        self.asked.push(list.to_owned());
        // (`null`: the server can't be reached.)
        let status = if self.members.is_null() { 503 } else { 200 };
        Answer::Response {
            status,
            body: serde_json::to_vec(&self.members).unwrap(),
        }
    }

    /// The store: each op in one transaction.
    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::BySpace { space_id } => records(&|r| r.space_id == *space_id),
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                records(&|_| true)
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::ChildrenOf { parents } => records(&|r| {
                r.payload.as_ref().is_some_and(|p| {
                    // Items by their parent, comments by their task.
                    let on = if p["type"] == "comment" {
                        "item"
                    } else {
                        "parent"
                    };
                    p.get("fields")
                        .and_then(|f| f.get(on))
                        .and_then(Value::as_str)
                        .is_some_and(|parent| parents.iter().any(|x| x == parent))
                })
            }),
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| {
                        self.records
                            .get(&row.record.id)
                            .map_or((0, 0), |s| (s.rev, s.seq))
                            != (row.base_rev, row.base_seq)
                    })
                    .map(|row| row.record.id.clone())
                    .collect();
                if conflicts.is_empty() {
                    for row in rows {
                        self.records
                            .insert(row.record.id.clone(), row.record.clone());
                    }
                }
                Answer::Put { conflicts }
            }
            StorageOp::RemoveUnchanged { revs } => {
                let mut ids = Vec::new();
                for r in revs {
                    match self.records.get(&r.id) {
                        Some(s) if s.rev != r.rev => ids.push(r.id.clone()),
                        _ => {
                            self.records.remove(&r.id);
                        }
                    }
                }
                Answer::Ids { ids }
            }
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf {
                key,
                expected,
                value,
            } => {
                if self.meta.get(key) == expected.as_ref() {
                    self.meta.insert(key.clone(), value.clone());
                    Answer::Put { conflicts: vec![] }
                } else {
                    Answer::Put {
                        conflicts: vec![key.clone()],
                    }
                }
            }
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e`; the core's notes.
    fn history(&mut self, e: HistoryEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::History(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Screen `key`'s model as JSON.
    fn screen(&self, key: &ScreenKey) -> Value {
        serde_json::to_value(self.core.screen(key).unwrap()).unwrap()
    }
}

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aadev1", "fields": fields })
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

/// Trashed at noon the day before.
const TRASHED: &str = "2026-12-15T11:00:00.000Z";

/// A world opened as `u1` with list `l1` (task `t1` in the trash, `t2` not, a comment on `t1`)
/// and list `l2` in the trash with task `t3`, the Trash shown.
fn world() -> World {
    world_in(&json!([]))
}

/// [`world`] with the spaces stored at the last pull.
fn world_in(spaces: &Value) -> World {
    let task = |deleted: Option<&str>, list: &str| json!({ "title": "Shop", "listId": list, "order": "a0", "deletedAt": deleted });
    let records = vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record(
            "l2",
            "l2",
            "list",
            &json!({ "name": "Old", "order": "a1", "deletedAt": TRASHED }),
        ),
        record("t1", "l1", "item", &task(Some(TRASHED), "l1")),
        record("t2", "l1", "item", &task(None, "l1")),
        record("t3", "l2", "item", &task(None, "l2")),
        record(
            "c1",
            "l1",
            "comment",
            &json!({ "item": "t1", "body": "hi", "author": "u1", "createdAt": TRASHED }),
        ),
    ];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start), spaces);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Trash,
    }));
    w.settle();
    w
}

/// What a call wrote, from its Done; panics on an error.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => ids.clone(),
        other => panic!("no clean Done first: {other:?}"),
    }
}

/// The ids the Trash shows: its lists', then its tasks'.
fn trash(w: &World) -> (Vec<String>, Vec<String>) {
    let s = w.screen(&ScreenKey::Trash);
    let ids = |k: &str| {
        s[k].as_array()
            .map(|a| {
                a.iter()
                    .map(|x| x["id"].as_str().unwrap().to_owned())
                    .collect()
            })
            .unwrap_or_default()
    };
    (ids("lists"), ids("tasks"))
}

// @feature:history.trash
#[test]
fn a_trashed_task_is_deleted_for_good_with_its_comments() {
    let mut w = world();
    assert_eq!(trash(&w), (vec!["l2".to_owned()], vec!["t1".to_owned()]));
    // Lists nobody shared are the user's: deleted for good, not left; tasks in them too.
    let s = w.screen(&ScreenKey::Trash);
    assert_eq!(s["lists"][0]["owned"], true);
    assert_eq!(s["tasks"][0]["canPurge"], true);
    // Empty trash deletes both.
    assert_eq!(s["emptyLists"], json!(["l2"]));
    assert_eq!(s["emptyTasks"], json!(["t1"]));
    // A task not in the trash stays.
    let notes = w.history(HistoryEvent::PurgeItems {
        now: NOON,
        ids: vec!["t1".into(), "t2".into()],
    });
    // Its end names what it was asked for, so the app knows its own reply.
    assert_eq!(wrote(&notes), vec!["t1".to_owned(), "t2".to_owned()]);
    assert!(notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
    assert!(!w.records.contains_key("t1"));
    assert!(!w.records.contains_key("c1"));
    assert!(w.records.contains_key("t2"));
    assert_eq!(trash(&w), (vec!["l2".to_owned()], vec![]));
    // A purge of what isn't in the trash any more writes nothing, and still ends with its id.
    let notes = w.history(HistoryEvent::PurgeItems {
        now: NOON,
        ids: vec!["t1".into()],
    });
    assert_eq!(wrote(&notes), vec!["t1".to_owned()]);
    assert!(!notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
}

// @feature:history.trash
#[test]
fn a_trashed_list_is_deleted_for_good_with_its_tasks() {
    let mut w = world();
    // A list not in the trash isn't deleted.
    let notes = w.history(HistoryEvent::PurgeList {
        now: NOON,
        id: "l1".into(),
    });
    assert_eq!(wrote(&notes), vec!["l1".to_owned()]);
    assert!(!notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
    assert!(w.records.contains_key("l1"));
    let notes = w.history(HistoryEvent::PurgeList {
        now: NOON,
        id: "l2".into(),
    });
    let gone = wrote(&notes);
    assert!(gone.contains(&"l2".to_owned()) && gone.contains(&"t3".to_owned()));
    assert!(!w.records.contains_key("l2"));
    assert!(!w.records.contains_key("t3"));
    assert_eq!(trash(&w), (vec![], vec!["t1".to_owned()]));
}

// The card's Restore while a Delete forever waits for its Undo to go: both can be asked for in one
// go, the purge before the restore is stored.
// @feature:history.trash
#[test]
fn what_was_restored_right_before_a_delete_forever_stays() {
    for last_first in [false, true] {
        let mut w = world();
        w.event(Event::Batch(BatchEvent::Restore {
            now: NOON,
            ids: vec!["t1".into()],
        }));
        w.event(Event::Lists(ListsEvent::Restore {
            now: NOON,
            id: "l2".into(),
        }));
        w.event(Event::History(HistoryEvent::PurgeItems {
            now: NOON,
            ids: vec!["t1".into()],
        }));
        w.event(Event::History(HistoryEvent::PurgeList {
            now: NOON,
            id: "l2".into(),
        }));
        w.settle_from(last_first);
        for id in ["t1", "c1", "l2", "t3"] {
            assert!(w.records.contains_key(id), "{id}, last first: {last_first}");
        }
        assert_eq!(trash(&w), (vec![], vec![]));
    }
}

/// A day and the thirty of the trash, in ms.
const DAY: i64 = 24 * 60 * 60 * 1000;

/// The clean-up `days` after noon: what it told.
fn cleaned_up(w: &mut World, days: i64) -> Vec<SyncOp> {
    w.now = NOON + days * DAY;
    let now = w.now;
    w.history(HistoryEvent::CleanUp { now })
}

// @feature:history.trash
#[test]
fn what_was_in_the_trash_for_thirty_days_goes_by_itself() {
    let mut w = world();
    // First seen in the trash now, by this device's clock: that counts as well as when it was.
    assert_eq!(cleaned_up(&mut w, 0), vec![]);
    assert_eq!(cleaned_up(&mut w, 29), vec![]);
    assert_eq!(trash(&w), (vec!["l2".to_owned()], vec!["t1".to_owned()]));
    let notes = cleaned_up(&mut w, 31);
    // No `Done`: a tap's end isn't mistaken for it.
    let [SyncOp::Received { ids }, SyncOp::PushSoon] = notes.as_slice() else {
        panic!("{notes:?}")
    };
    // The task with its comment, the list with its task; the others stay.
    for id in ["t1", "c1", "l2", "t3"] {
        assert!(ids.iter().any(|x| x == id), "{id}: {ids:?}");
        assert!(!w.records.contains_key(id), "{id}");
    }
    assert!(w.records.contains_key("l1") && w.records.contains_key("t2"));
    // The Trash shown follows.
    assert_eq!(trash(&w), (vec![], vec![]));
}

// @feature:history.trash
#[test]
fn the_clean_up_runs_once_a_day_however_often_its_sent() {
    let mut w = world();
    cleaned_up(&mut w, 0);
    cleaned_up(&mut w, 30);
    // Due by now, but the last one was less than a day ago.
    w.now = NOON + 31 * DAY - 1;
    let now = w.now;
    assert_eq!(w.history(HistoryEvent::CleanUp { now }), vec![]);
    assert!(w.records.contains_key("t1"));
    assert!(!cleaned_up(&mut w, 32).is_empty());
    assert!(!w.records.contains_key("t1"));
}

// @feature:history.trash
#[test]
fn what_came_out_of_the_trash_or_isnt_the_users_stays() {
    let space =
        |id: &str, role: &str| json!({ "id": id, "kind": "list", "role": role, "members": 2 });
    // An editor's list in the trash is its owner's to delete, a viewer's tasks aren't theirs.
    let mut w = world_in(&json!([space("l1", "viewer"), space("l2", "editor")]));
    cleaned_up(&mut w, 0);
    assert_eq!(cleaned_up(&mut w, 31), vec![]);
    assert!(w.records.contains_key("t1") && w.records.contains_key("l2"));
    // Taken out and put in again: its thirty days start over.
    let mut w = world();
    cleaned_up(&mut w, 0);
    let again = json!("2027-01-10T11:00:00.000Z");
    let t1 = w.records.get_mut("t1").unwrap();
    t1.payload.as_mut().unwrap()["fields"]["deletedAt"] = again;
    cleaned_up(&mut w, 31);
    assert!(w.records.contains_key("t1"));
    assert!(!w.records.contains_key("l2"));
}

// @feature:attachments.remove
#[test]
fn a_removed_file_is_deleted_with_a_server_and_never_a_local_profiles() {
    for local in [false, true] {
        let mut w = world();
        if local {
            w.event(Event::Files(FilesEvent::Local { now: NOON }));
        }
        let entry = |deleted: Value| {
            json!({ "t": "00000000100aadev1", "fields": {
                "name": "a.txt", "type": "text/plain", "size": 1, "key": "k",
                "addedAt": TRASHED, "deletedAt": deleted,
            }})
        };
        // One removed, one there, one removed here and still on another task.
        let on = |w: &mut World, id: &str, files: Value| {
            let task = w.records.get_mut(id).unwrap();
            task.payload.as_mut().unwrap()["fields"]["attachments"] = files;
        };
        on(
            &mut w,
            "t2",
            json!({ "gone": entry(json!(TRASHED)), "there": entry(Value::Null), "both": entry(json!(TRASHED)) }),
        );
        on(&mut w, "t1", json!({ "both": entry(Value::Null) }));
        w.meta.insert(
            "spaces".into(),
            json!([{ "id": "l1", "kind": "list", "role": "owner", "members": 1 }]).to_string(),
        );
        let notes = cleaned_up(&mut w, 0);
        assert!(
            !notes.iter().any(|n| matches!(n, SyncOp::Warn { .. })),
            "{notes:?}"
        );
        let asked: Vec<&str> = if local {
            vec![]
        } else {
            vec!["Post /files/missing", "Delete /spaces/l1/files/gone"]
        };
        assert_eq!(w.files_asked, asked, "local: {local}");
    }
}

// @feature:history.trash
#[test]
fn others_lists_are_left_and_a_viewer_deletes_nothing_for_good() {
    let space =
        |id: &str, role: &str| json!({ "id": id, "kind": "list", "role": role, "members": 2 });
    let w = world_in(&json!([space("l1", "viewer"), space("l2", "editor")]));
    let s = w.screen(&ScreenKey::Trash);
    // Someone else owns l2: it can only be left. t1 is in a list the user only views.
    assert_eq!(s["lists"][0]["id"], "l2");
    assert!(s["lists"][0].get("owned").is_none());
    assert!(s["tasks"][0].get("canPurge").is_none());
    // Empty trash has nothing it may delete.
    assert!(s.get("emptyLists").is_none() && s.get("emptyTasks").is_none());
}

/// A done task `id` in `list`, completed at `at`, won't do when `cancelled`.
fn done(id: &str, list: &str, at: &str, cancelled: bool) -> LocalRecord {
    record(
        id,
        list,
        "item",
        &json!({ "title": id, "listId": list, "order": "a0", "completedAt": at, "cancelled": cancelled }),
    )
}

/// The Completed page for `key` as shown: (day, count, ids) per day, and whether there are more.
fn completed(w: &mut World, key: &ScreenKey) -> (Vec<(String, u64, Vec<String>)>, Value) {
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let s = w.screen(key);
    let days = s["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| {
            let ids = d["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["id"].as_str().unwrap().to_owned())
                .collect();
            (
                d["day"].as_str().unwrap().to_owned(),
                d["count"].as_u64().unwrap(),
                ids,
            )
        })
        .collect();
    (days, s)
}

fn completed_world() -> World {
    let records = vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record(
            "l2",
            "l2",
            "list",
            &json!({ "name": "Work", "order": "a1" }),
        ),
        // 00:30 in Berlin on the 16th is still the 15th in UTC.
        done("a", "l1", "2026-12-15T23:30:00.000Z", false),
        done("b", "l2", "2026-12-16T09:00:00.000Z", false),
        done("c", "l1", "2026-12-14T10:00:00.000Z", false),
        done("d", "l2", "2026-12-14T09:00:00.000Z", false),
        done("x", "l1", "2026-12-16T08:00:00.000Z", true),
        record(
            "o",
            "l1",
            "item",
            &json!({ "title": "open", "listId": "l1", "order": "a1" }),
        ),
    ];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new(
        "u1",
        NOON,
        &records,
        &json!("unset"),
        Some(&start),
        &json!([]),
    )
}

// @feature:history.completed
#[test]
fn completed_tasks_of_every_list_by_the_day_they_were_done() {
    let mut w = completed_world();
    let key = ScreenKey::Completed {
        wontdo: false,
        folded: vec![],
        limit: None,
    };
    let (days, s) = completed(&mut w, &key);
    let day = |d: &str, n: u64, ids: &[&str]| {
        (
            d.to_owned(),
            n,
            ids.iter().map(|i| (*i).to_owned()).collect::<Vec<_>>(),
        )
    };
    assert_eq!(
        days,
        vec![
            day("2026-12-16", 2, &["b", "a"]),
            day("2026-12-14", 2, &["c", "d"]),
        ]
    );
    assert_eq!(s["hasWontdo"], true);
    assert!(s.get("more").is_none());
    // The Won't do tab: the won't-do ones alone.
    let key = ScreenKey::Completed {
        wontdo: true,
        folded: vec![],
        limit: None,
    };
    let (days, _) = completed(&mut w, &key);
    assert_eq!(days, vec![day("2026-12-16", 1, &["x"])]);
}

// @feature:history.completed
#[test]
fn a_folded_day_and_a_long_history_show_their_counts_without_every_row() {
    let mut w = completed_world();
    let key = ScreenKey::Completed {
        wontdo: false,
        folded: vec!["2026-12-16".into()],
        limit: Some(1),
    };
    let (days, s) = completed(&mut w, &key);
    // The folded day's heading alone; one row of the next, whose count is whole; more to come.
    assert_eq!(
        days,
        vec![
            ("2026-12-16".to_owned(), 2, vec![]),
            ("2026-12-14".to_owned(), 2, vec!["c".to_owned()]),
        ]
    );
    assert_eq!(s["days"][0]["folded"], true);
    assert_eq!(s["more"], true);
}

/// A kept task: `t9` in `l1`, renamed here, deleted for good by `u2` meanwhile.
fn kept_world() -> World {
    kept_world_in(world())
}

/// [`kept_world`] in world `w`.
fn kept_world_in(mut w: World) -> World {
    keep_a_task(&mut w);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Drafts,
    }));
    w.settle();
    w
}

/// What [`kept_world`] keeps, before anyone looks at Drafts.
fn keep_a_task(w: &mut World) {
    let payload = |title: &str| {
        json!({ "type": "item", "schema": 4, "t": "00000000100aadev2",
                "fields": { "title": title, "listId": "l1", "order": "a5", "body": "" },
                "ts": { "title": "00000000100aadev2" } })
    };
    let kept = json!([{
        "id": "t9", "spaceId": "l1", "keyId": "k1",
        "payload": payload("Call [Ana](https://example.com)"),
        "synced": payload("Call Ana"),
        "at": NOON - 60_000,
    }]);
    w.meta.insert("rescued".into(), kept.to_string());
    let log = LocalRecord {
        payload: json!({ "type": "log", "schema": 4, "t": "00000000100aadev3", "by": "u2",
            "entries": [{ "item": "t9", "k": "deleted", "at": NOON - 30_000 }] })
        .as_object()
        .cloned(),
        ..record("g1", "l1", "log", &json!({}))
    };
    w.records.insert("g1".into(), log.clone());
    w.event(Event::Screens(ScreensEvent::Changed {
        ids: vec!["g1".into()],
    }));
    w.settle();
}

// @feature:history.drafts
#[test]
fn a_kept_task_shows_with_what_happened_to_it_and_comes_back() {
    let mut w = kept_world();
    let s = w.screen(&ScreenKey::Drafts);
    let d = &s["drafts"][0];
    assert_eq!(d["id"], "t9");
    assert_eq!(d["title"], "Call Ana");
    assert_eq!(d["list"], json!({ "name": "Home" }));
    assert_eq!(
        d["fate"],
        json!({ "by": "" }),
        "deleted for good by someone else"
    );
    assert_eq!(d["day"], "2026-12-16");
    assert_eq!(d["days"], 0);
    assert_eq!(s["drafts"].as_array().unwrap().len(), 1);

    let notes = w.history(HistoryEvent::RestoreDraft {
        now: NOON,
        id: "t9".into(),
        inbox: "l1".into(),
    });
    let ids = wrote(&notes);
    assert!(ids.contains(&"t9".to_owned()), "{ids:?}");
    w.settle();
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"], json!([]));
    let task = ids.iter().find(|i| *i != "t9").unwrap();
    assert!(w.records.contains_key(task), "a task again");
}

/// Routines made or changed here, without the lists they were in: each a row with its name, one of
/// Only me without a list, and none says more of what happened to it than this device knows; Restore makes it again as the user's own.
// @feature:history.drafts
#[test]
fn a_kept_routine_shows_and_comes_back() {
    let mut w = world();
    let me = "u1".to_owned();
    let kept = |id: &str, space: &str, name: &str, at: i64| {
        json!({ "id": id, "spaceId": space, "keyId": "k1", "at": at,
            "payload": { "type": "habit", "schema": 4, "t": "00000000100aadev2", "ts": {},
                "fields": { "name": name, "order": "a5", "startDate": "2026-12-01",
                    "goal": { "per": "day", "count": 1 } } } })
    };
    let list = json!([
        kept("h1", "gone", "Stretch", NOON - 60_000),
        kept("h2", &me, "Read", NOON - 120_000),
        kept("h3", "l2", "Run", NOON - 180_000),
    ]);
    w.meta.insert("rescued".into(), list.to_string());
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Drafts,
    }));
    w.settle();
    let s = w.screen(&ScreenKey::Drafts);
    let rows: Vec<Value> = (s["drafts"].as_array().unwrap().iter())
        .map(|d| json!([d["id"], d["title"], d["own"], d["list"], d["fate"]]))
        .collect();
    assert_eq!(
        json!(rows),
        json!([
            ["h1", "Stretch", null, null, { "gone": true }],
            ["h2", "Read", true, null, {}],
            ["h3", "Run", null, { "name": "Old" }, { "lost": true }]
        ])
    );

    let notes = w.history(HistoryEvent::RestoreDraft {
        now: NOON,
        id: "h1".into(),
        inbox: "l1".into(),
    });
    let ids = wrote(&notes);
    w.settle();
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"][0]["id"], "h2");
    let new = ids.iter().find(|i| *i != "h1").unwrap();
    let made = &w.records[new];
    assert_eq!(made.space_id, me);
    let p = made.payload.as_ref().unwrap();
    assert_eq!(
        (&p["type"], &p["fields"]["name"]),
        (&json!("habit"), &json!("Stretch"))
    );
}

/// A comment that a move left behind: no draft while the task is in the other list, one once it
/// was deleted there (Kw8dzUlF).
// @feature:history.drafts
#[test]
fn a_task_kept_for_a_comment_is_a_draft_only_once_it_is_gone() {
    let mut w = world();
    let kept = json!([{
        "id": "t9", "spaceId": "l1", "keyId": "k1", "context": true,
        "payload": { "type": "item", "schema": 4, "t": "00000000100aadev2",
            "fields": { "title": "Call Ana", "listId": "l1", "order": "a5" }, "ts": {} },
        "at": NOON - 60_000,
    }]);
    w.meta.insert("rescued".into(), kept.to_string());
    let comment = json!({ "item": "t9", "body": "ask her" });
    let copy = json!({ "title": "Call Ana", "order": "a5", "formerIds": ["t9"] });
    for r in [
        record("c9", "l1", "comment", &comment),
        record("t10", "l1", "item", &copy),
    ] {
        w.records.insert(r.id.clone(), r);
    }
    let changed = |w: &mut World, ids: &[&str]| {
        w.event(Event::Screens(ScreensEvent::Changed {
            ids: ids.iter().map(|id| (*id).to_owned()).collect(),
        }));
        w.settle();
    };
    changed(&mut w, &["c9", "t10"]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Drafts,
    }));
    w.settle();
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"], json!([]));
    w.records.remove("t10");
    changed(&mut w, &["t10"]);
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"][0]["id"], "t9");
}

/// A comment changed here and deleted elsewhere, on a task that was moved: called as the task is
/// now (Kw8dzUlF).
// @feature:history.drafts
#[test]
fn a_comments_draft_tells_the_title_of_its_moved_task() {
    let mut w = world();
    let kept = json!([{
        "id": "c9", "spaceId": "l1", "keyId": "k1",
        "payload": { "type": "comment", "schema": 4, "t": "00000000100aadev2",
            "fields": { "item": "t9", "body": "ask her" }, "ts": {} },
        "at": NOON - 60_000,
    }]);
    w.meta.insert("rescued".into(), kept.to_string());
    let copy = json!({ "title": "Call Ana", "order": "a5", "formerIds": ["t9"] });
    w.records
        .insert("t10".into(), record("t10", "l1", "item", &copy));
    w.event(Event::Screens(ScreensEvent::Changed {
        ids: vec!["t10".into()],
    }));
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Drafts,
    }));
    w.settle();
    let s = w.screen(&ScreenKey::Drafts);
    assert_eq!(s["drafts"][0]["id"], "c9");
    assert_eq!(s["drafts"][0]["title"], "Call Ana");
}

/// Its row is there until the restore is through: a second tap doesn't make a second task, and a
/// late one is no failure.
// @feature:history.drafts
#[test]
fn a_draft_restored_twice_is_one_task() {
    let mut w = kept_world();
    let tap = || HistoryEvent::RestoreDraft {
        now: NOON,
        id: "t9".into(),
        inbox: "l1".into(),
    };
    let tasks = |w: &World| {
        let of = |r: &&LocalRecord| {
            let p = r.payload.as_ref().unwrap();
            p["type"] == "item" && p["fields"]["title"] == "Call [Ana](https://example.com)"
        };
        w.records.values().filter(of).count()
    };
    w.event(Event::History(tap()));
    let mut notes = w.history(tap());
    assert_eq!(tasks(&w), 1);
    notes.extend(w.history(tap()));
    assert_eq!(tasks(&w), 1);
    assert!(
        !notes
            .iter()
            .any(|n| matches!(n, SyncOp::Done { error: Some(_), .. })),
        "{notes:?}"
    );
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"], json!([]));
}

/// The apps tell of a draft that wasn't there the first time they looked: until what's kept was
/// read there's no page, not an empty one.
// @feature:history.drafts
#[test]
fn drafts_wait_until_whats_kept_was_read() {
    let looks = |mut w: World| {
        w.event(Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Drafts,
        }));
        let mut looks = vec![];
        loop {
            if let Some(drafts) = w.screen(&ScreenKey::Drafts)["drafts"].as_array() {
                looks.push(drafts.len());
            }
            if w.open.is_empty() {
                return looks;
            }
            w.settle_one(false);
        }
    };
    let mut w = world();
    keep_a_task(&mut w);
    let kept = looks(w);
    assert!(!kept.is_empty() && kept.iter().all(|n| *n == 1), "{kept:?}");
    // Nothing kept: the page still comes.
    assert_eq!(looks(world()).last(), Some(&0));
}

// @feature:history.drafts
#[test]
fn a_draft_let_go_is_gone_from_this_device() {
    let mut w = kept_world();
    let notes = w.history(HistoryEvent::LetGoDraft {
        now: NOON,
        id: "t9".into(),
    });
    wrote(&notes);
    w.settle();
    assert_eq!(w.screen(&ScreenKey::Drafts)["drafts"], json!([]));
}

/// 0mn7OSZk: `u2`, who shares no profile name, deleted the kept task in `l1`, which the user
/// shares with them: Drafts and Activity ask the server who's in `l1` (once) and name `u2` by
/// their address, as the web's `nameOf`, not "Someone".
// @feature:history.drafts
#[test]
fn someone_without_a_profile_name_is_named_by_their_address() {
    let spaces = json!([
        { "id": "u1", "kind": "personal", "role": "owner", "members": 1 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2 },
    ]);
    let mut w = world_in(&spaces);
    w.members = json!({
        "members": [
            { "id": "u1", "email": "me@example.com", "publicKey": "", "role": "owner" },
            { "id": "u2", "email": "dana.lee@example.com", "publicKey": "", "role": "editor" },
        ],
        "invited": [],
    });
    let mut w = kept_world_in(w);
    let s = w.screen(&ScreenKey::Drafts);
    assert_eq!(s["drafts"][0]["fate"], json!({ "by": "dana.lee" }));
    assert_eq!(w.asked, ["l1"]);

    let activity = ScreenKey::Activity {
        filters: ensydo_core::screens::activity::Filters::default(),
        limit: 0,
    };
    w.event(Event::Screens(ScreensEvent::Show {
        key: activity.clone(),
    }));
    w.settle();
    let s = w.screen(&activity);
    let by = s["cards"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|c| c["lines"].as_array().unwrap())
        .find(|l| l["by"]["id"] == "u2")
        .map(|l| l["by"]["name"].clone());
    assert_eq!(by, Some(json!("dana.lee")), "{s}");
    let people: Vec<_> = s["people"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].clone())
        .collect();
    assert!(people.contains(&json!("dana.lee")), "{people:?}");
    // Asked once: the address is known now.
    assert_eq!(w.asked, ["l1"]);
}

/// 0mn7OSZk: `u2`, who deleted the kept task in `l1`, isn't among `l1`'s people anymore (they
/// left), so Activity and For you can't name them. Shown again and again, they ask the server who's
/// in `l1` once (`members`): again only when its people changed. So does an ask that fails
/// (offline), until the next sync.
fn asked_once_for_whom_they_cant_name(members: Value) {
    let spaces = json!([
        { "id": "u1", "kind": "personal", "role": "owner", "members": 1 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2 },
    ]);
    let mut w = world_in(&spaces);
    w.members = members;
    let mut w = kept_world_in(w);
    assert_eq!(w.asked, ["l1"]);
    w.event(Event::Screens(ScreensEvent::Hide {
        key: ScreenKey::Drafts,
    }));
    w.settle();
    for n in 1..=3 {
        let activity = ScreenKey::Activity {
            filters: ensydo_core::screens::activity::Filters::default(),
            limit: n,
        };
        let updates = ScreenKey::Updates {
            opened: NOON + i64::from(n),
            limit: n,
        };
        for key in [activity, updates] {
            w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
            w.settle();
            w.event(Event::Screens(ScreensEvent::Hide { key }));
            w.settle();
        }
    }
    assert_eq!(w.asked, ["l1"]);
}

// @feature:history.activity
#[test]
fn a_list_whose_someone_stays_unnamed_is_asked_once() {
    asked_once_for_whom_they_cant_name(json!({
        "members": [{ "id": "u1", "email": "me@example.com", "publicKey": "", "role": "owner" }],
        "invited": [],
    }));
}

// @feature:history.activity
#[test]
fn a_failed_ask_for_whom_they_cant_name_isnt_repeated() {
    asked_once_for_whom_they_cant_name(Value::Null);
}

/// 0mn7OSZk: a world opened as `u1` with list `l1`, which they share with `u2` (`dana.lee@…`, no
/// profile, so no profile name), and `task` in it with Dana's comment "Called the plumber".
fn dana_world(task: &Value) -> World {
    let records = vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record("t5", "l1", "item", task),
        record(
            "c5",
            "l1",
            "comment",
            &json!({ "item": "t5", "body": "Called the plumber", "author": "u2",
                     "createdAt": TRASHED }),
        ),
    ];
    let spaces = json!([
        { "id": "u1", "kind": "personal", "role": "owner", "members": 1 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2 },
    ]);
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!("unset"), None, &spaces);
    w.members = json!({
        "members": [
            { "id": "u1", "email": "me@example.com", "publicKey": "", "role": "owner" },
            { "id": "u2", "email": "dana.lee@example.com", "publicKey": "", "role": "editor" },
        ],
        "invited": [],
    });
    w.start("u1", &start);
    w
}

impl World {
    /// Reads the stored spaces, as the app's first screens do: the card asks only for a list
    /// they say is shared (and a list with a task assigned to someone else is asked then).
    fn read_spaces(&mut self) {
        self.show(&ScreenKey::Alarms);
        self.hide(&ScreenKey::Alarms);
    }

    /// Shows `key` (and answers what that asks); its model as JSON.
    fn show(&mut self, key: &ScreenKey) -> Value {
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        self.screen(key)
    }

    /// Hides `key`.
    fn hide(&mut self, key: &ScreenKey) {
        self.event(Event::Screens(ScreensEvent::Hide { key: key.clone() }));
        self.settle();
    }

    /// Shown screen `key` as the shell reads it (with its rows' people).
    fn shell(&self, key: &ScreenKey) -> Value {
        serde_json::from_str(&self.core.screens().shell_json(key).unwrap().unwrap()).unwrap()
    }
}

fn task_key() -> ScreenKey {
    ScreenKey::Task { id: "t5".into() }
}

fn search_key(query: &str) -> ScreenKey {
    ScreenKey::Search {
        query: query.into(),
        opened: Vec::new(),
        related: Vec::new(),
    }
}

/// A task nobody is assigned: only who wrote its comment is unknown.
fn unassigned() -> Value {
    json!({ "title": "Paint the fence", "listId": "l1", "order": "a0" })
}

/// 0mn7OSZk: the card names Dana, who wrote a comment and has no profile name, by her address
/// (TaskComments.svelte's `nameOf(author, email)`), as the Share sheet does: it asks who's in
/// `l1` (once), not "Someone".
// @feature:comments.add
#[test]
fn a_comment_names_its_author_by_their_address() {
    let mut w = dana_world(&unassigned());
    w.read_spaces();
    assert!(w.asked.is_empty(), "{:?}", w.asked);
    let s = w.show(&task_key());
    assert_eq!(s["comments"][0]["author"], json!("u2"), "{s}");
    assert_eq!(s["comments"][0]["name"], json!("dana.lee"), "{s}");
    assert_eq!(w.asked, ["l1"]);
}

/// 0mn7OSZk: Search names Dana, who has no profile name, by her address: as the author of the
/// comment a task is found by, and among the people `@` offers (the members of the user's lists,
/// `SearchDialog.svelte`'s `people`); `l1` is asked for once.
// @feature:search.filters
#[test]
fn search_names_someone_without_a_profile_name_by_their_address() {
    let mut w = dana_world(&unassigned());
    let s = w.show(&search_key("plumber"));
    let context = &s["tasks"][0]["context"];
    assert_eq!(context["source"]["author"], json!("u2"), "{s}");
    assert_eq!(context["source"]["name"], json!("dana.lee"), "{s}");
    assert_eq!(w.asked, ["l1"]);

    let mut w = dana_world(&unassigned());
    let s = w.show(&search_key("@"));
    let dana = s["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["token"] == "@u2")
        .cloned();
    assert_eq!(
        dana.map(|o| o["name"].clone()),
        Some(json!("dana.lee")),
        "{s}"
    );
    assert_eq!(w.asked, ["l1"]);
    // Picked, it's a filter: her tasks.
    let s = w.show(&search_key("@u2 "));
    assert_eq!(s["filters"][0]["name"], json!("dana.lee"), "{s}");
}

/// 0mn7OSZk: the card, a row and the list's assignee filter name Dana, the task's assignee, who
/// has no profile name, by her address, as the Share sheet does.
// @feature:tasks.assign
#[test]
fn an_assignee_without_a_profile_name_is_named_by_their_address() {
    let assigned = json!({ "title": "Fix the tap", "listId": "l1", "order": "a0",
                           "assignee": "u2" });
    let mut w = dana_world(&assigned);
    w.read_spaces();
    let s = w.show(&task_key());
    assert_eq!(s["assignee"]["id"], json!("u2"), "{s}");
    assert_eq!(s["assignee"]["name"], json!("dana.lee"), "{s}");
    assert_eq!(s["comments"][0]["name"], json!("dana.lee"), "{s}");

    let list = ScreenKey::List {
        id: "l1".into(),
        look: Default::default(),
    };
    let s = w.show(&list);
    let dana = s["filters"]["assignees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "u2")
        .cloned();
    assert_eq!(
        dana.map(|p| p["name"].clone()),
        Some(json!("dana.lee")),
        "{s}"
    );
    let s = w.shell(&list);
    assert_eq!(s["rowPeople"]["u2"]["name"], json!("dana.lee"), "{s}");
    assert_eq!(w.asked, ["l1"]);
}

/// 0mn7OSZk: shown and hidden again and again, the card, the list and Search ask who's in `l1`
/// once a run to name Dana: whether the answer names her (`members`) or not (she left).
fn asked_once_by_the_card_the_list_and_search(members: Option<Value>) {
    let mut w = dana_world(&unassigned());
    if let Some(members) = members {
        w.members = members;
    }
    w.read_spaces();
    let list = ScreenKey::List {
        id: "l1".into(),
        look: Default::default(),
    };
    for _ in 0..3 {
        for key in [
            task_key(),
            list.clone(),
            search_key("plumber"),
            search_key("@"),
        ] {
            w.show(&key);
            w.hide(&key);
        }
    }
    assert_eq!(w.asked, ["l1"]);
}

// @feature:comments.add
#[test]
fn the_card_the_list_and_search_ask_for_a_list_once() {
    asked_once_by_the_card_the_list_and_search(None);
}

// @feature:comments.add
#[test]
fn the_card_the_list_and_search_ask_once_for_someone_who_left() {
    asked_once_by_the_card_the_list_and_search(Some(json!({
        "members": [{ "id": "u1", "email": "me@example.com", "publicKey": "", "role": "owner" }],
        "invited": [],
    })));
}
