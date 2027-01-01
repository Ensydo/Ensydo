//! Bulk actions (`features::batch`, wACw0oRv) on a core whose engine a [`World`] answers like a
//! store: Done completes the open tasks (a repeating one moves on and leaves a completed copy),
//! Delete trashes each with its subtasks, Date sets the start keeping each task's own time, Move
//! puts them into a section or another list.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::batch::{
    DropDay, Event as BatchEvent, ItemKind, MovedWithin, Place, RescheduleTo, Toast, TodayDrop,
    Undoable,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::board::ColumnKey;
use ensydo_core::screens::smart_board::SmartOf;
use ensydo_core::screens::views::ViewKind;
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::js::stringify;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::payload::{has_null_for_empty, parse_payload};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;

/// The shell: a store answering every storage request at once, and the notifications.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    /// The server's answer to `/spaces/l2/members`, and how often it was asked.
    members: (u16, Value),
    asked: u32,
    /// Writes of a task with this title fail (a full disk).
    broken: Option<&'static str>,
    /// Records that can't be read as they are (a newer app's): written all the same.
    unread: Vec<&'static str>,
}

/// A written record's payload parses, and says no null for a field with an empty value.
fn parses(record: &LocalRecord, now: i64) {
    if let Some(payload) = &record.payload {
        let json = stringify(&Value::Object(payload.clone()));
        if let Err(e) = parse_payload(&json, now) {
            panic!("{}: {e}: {json}", record.id);
        }
        assert!(!has_null_for_empty(payload), "{}: {json}", record.id);
    }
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
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            now,
            members: (503, json!({})),
            asked: 0,
            broken: None,
            unread: Vec::new(),
        };
        w.event(Event::Sync(SyncEvent::Open {
            now,
            user_id: me.into(),
            before_merge: false,
        }));
        w.settle();
        if let Some(language) = start {
            w.event(Event::Screens(ScreensEvent::Start {
                now,
                zone: language["zone"].as_str().unwrap().into(),
                me: Some(me.into()),
                email: None,
                inbox_name: "Inbox".into(),
                language: serde_json::from_value::<Language>(language["language"].clone()).unwrap(),
                week_starts_on: None,
                server: None,
            }));
            w.settle();
        }
        w.notes.clear();
        w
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
            let r = if last_first {
                self.open.pop().unwrap()
            } else {
                self.open.remove(0)
            };
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(ServerOp::Fetch { path, .. }) => {
                    assert!(path.ends_with("/spaces/l2/members"), "asked {path}");
                    self.asked += 1;
                    Answer::Response {
                        status: self.members.0,
                        body: serde_json::to_vec(&self.members.1).unwrap(),
                    }
                }
                other => panic!("not a storage request: {other:?}"),
            };
            let requests = self
                .core
                .resolve_at(r.id.unwrap(), self.now, answer)
                .unwrap();
            self.take(requests);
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
                    p.get("fields")
                        .and_then(|f| f.get("parent"))
                        .and_then(Value::as_str)
                        .is_some_and(|parent| parents.iter().any(|x| x == parent))
                })
            }),
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows }
                if self.broken.is_some_and(|title| {
                    rows.iter().any(|row| {
                        let fields = row.record.payload.as_ref().and_then(|p| p.get("fields"));
                        fields.and_then(|f| f.get("title")) == Some(&json!(title))
                    })
                }) =>
            {
                Answer::Failed {
                    message: "disk full".into(),
                }
            }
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
                        if !self.unread.contains(&row.record.id.as_str()) {
                            parses(&row.record, self.now);
                        }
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

    /// Runs `e`; the core's notes, the batch's Done first.
    fn batch(&mut self, e: BatchEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Batch(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Task `id`'s stored fields.
    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }
}

fn item(id: &str, list: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    LocalRecord {
        id: id.into(),
        space_id: list.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "item", "schema": 4, "t": "00000000100aadev1", "fields": f })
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

fn list(id: &str) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: id.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aadev1",
                         "fields": { "name": id, "order": "a0" } })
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

fn section(id: &str, list: &str) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: list.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "section", "schema": 4, "t": "00000000100aadev1",
                         "fields": { "name": id, "order": "a0" } })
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

fn world(records: &[LocalRecord], reminder: &Value) -> World {
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new("u1", NOON, records, reminder, Some(&start))
}

/// The batch ended without an error, and a push follows.
fn done_well(notes: &[SyncOp]) {
    assert!(
        notes.iter().any(|n| matches!(
            n,
            SyncOp::Done {
                call: Call::Batch { .. },
                error: None
            }
        )),
        "{notes:?}"
    );
    assert!(notes.contains(&SyncOp::PushSoon), "{notes:?}");
}

/// The batch ended without an error and had nothing to write.
fn nothing_to_do(notes: &[SyncOp]) {
    assert!(
        notes.iter().any(|n| matches!(
            n,
            SyncOp::Done { call: Call::Batch { ids, .. }, error: None } if ids.is_empty()
        )),
        "{notes:?}"
    );
    assert!(!notes.contains(&SyncOp::PushSoon), "{notes:?}");
}

#[test]
fn done_completes_the_open_ones_and_moves_a_repeating_one_on() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "b",
                "l1",
                &json!({ "completedAt": "2026-12-01T10:00:00.000Z" }),
            ),
            item(
                "r",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null },
                                     "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::Complete {
        now: NOON,
        ids: vec!["a".into(), "b".into(), "r".into()],
    }));
    assert!(w.fields("a")["completedAt"].is_string());
    // Already done: as it was.
    assert_eq!(
        w.fields("b")["completedAt"],
        json!("2026-12-01T10:00:00.000Z")
    );
    // Repeating: open, on its next day.
    assert!(w.fields("r").get("completedAt").is_none_or(Value::is_null));
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
}

// @feature:tasks.complete
#[test]
fn not_done_reopens_the_done_ones_and_ends_wont_do() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "completedAt": "2026-12-01T10:00:00.000Z", "completedBy": "u1" }),
            ),
            item(
                "w",
                "l1",
                &json!({ "completedAt": "2026-12-01T10:00:00.000Z", "cancelled": true }),
            ),
            item("o", "l1", &json!({ "title": "open" })),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::Reopen {
        now: NOON,
        ids: vec!["a".into(), "w".into(), "o".into()],
    }));
    assert!(w.fields("a")["completedAt"].is_null());
    assert!(w.fields("a")["completedBy"].is_null());
    assert!(w.fields("w")["completedAt"].is_null());
    assert_eq!(w.fields("w")["cancelled"], json!(false));
    // Open already: as it was.
    assert!(w.fields("o").get("completedAt").is_none_or(Value::is_null));
}

// @feature:tasks.wont-do
#[test]
fn wont_do_closes_the_open_ones_and_turns_a_done_one() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "b",
                "l1",
                &json!({ "completedAt": "2026-12-01T10:00:00.000Z" }),
            ),
            item("n", "l1", &json!({ "kind": "note" })),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["a".into(), "b".into(), "n".into()],
        series: false,
    }));
    assert!(w.fields("a")["completedAt"].is_string());
    assert_eq!(w.fields("a")["cancelled"], json!(true));
    // Done already: kept done, now won't do.
    assert_eq!(
        w.fields("b")["completedAt"],
        json!("2026-12-01T10:00:00.000Z")
    );
    assert_eq!(w.fields("b")["cancelled"], json!(true));
    // A note: as it was.
    assert!(
        w.fields("n")
            .get("cancelled")
            .is_none_or(|c| c != &json!(true))
    );
}

#[test]
fn wont_do_skips_one_given_up_already_and_reads_without_series() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "wontDo", "now": 1, "ids": ["a"] }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::WontDo {
            now: 1,
            ids: vec!["a".into()],
            series: false
        })
    );
    let mut w = world(
        &[
            list("l1"),
            item("c", "l1", &json!({ "cancelled": true })),
            item("p", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["c".into(), "p".into()],
        series: true,
    }));
    // Given up already: as it was.
    assert!(w.fields("c").get("completedAt").is_none_or(Value::is_null));
    // `series` on one that doesn't repeat: closed as any other.
    assert!(w.fields("p")["completedAt"].is_string());
    assert_eq!(w.fields("p")["cancelled"], json!(true));
}

// @feature:tasks.repeat-wont-do
#[test]
fn wont_do_on_a_repeating_one_gives_up_this_one_or_the_series() {
    let repeating = json!({ "start": { "date": "2026-12-16", "time": null },
                            "repeat": { "freq": "daily", "interval": 1 } });
    let mut w = world(
        &[
            list("l1"),
            item("r", "l1", &repeating),
            item("s", "l1", &repeating),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["r".into()],
        series: false,
    }));
    // This one: open, on its next day, with a won't-do copy left behind.
    assert!(w.fields("r").get("completedAt").is_none_or(Value::is_null));
    assert_ne!(w.fields("r")["cancelled"], json!(true));
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
    let copies: Vec<_> = w
        .records
        .keys()
        .filter(|id| !["l1", "r", "s"].contains(&id.as_str()))
        .filter(|id| w.records[*id].payload.as_ref().unwrap()["type"] == json!("item"))
        .cloned()
        .collect();
    assert_eq!(copies.len(), 1, "{copies:?}");
    assert_eq!(w.fields(&copies[0])["cancelled"], json!(true));
    assert!(w.fields(&copies[0])["completedAt"].is_string());

    done_well(&w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["s".into()],
        series: true,
    }));
    // The series: closed where it was, its rule kept.
    assert!(w.fields("s")["completedAt"].is_string());
    assert_eq!(w.fields("s")["cancelled"], json!(true));
    assert_eq!(w.fields("s")["start"]["date"], json!("2026-12-16"));
    assert_eq!(w.fields("s")["repeat"]["freq"], json!("daily"));
}

#[test]
fn skip_moves_a_repeating_one_on_without_a_copy_and_undo_puts_it_back() {
    let repeating = json!({ "start": { "date": "2026-12-16", "time": null },
                            "repeat": { "freq": "daily", "interval": 1 } });
    let mut done = repeating.clone();
    done["completedAt"] = json!("2026-12-16T08:00:00.000Z");
    let mut note = repeating.clone();
    note["kind"] = json!("note");
    let mut w = world(
        &[
            list("l1"),
            item("r", "l1", &repeating),
            item(
                "once",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null } }),
            ),
            item("done", "l1", &done),
            item("note", "l1", &note),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Skip {
        now: NOON,
        ids: vec!["r".into(), "once".into(), "done".into(), "note".into()],
    });
    // Only the open repeating task moves on, and nothing else is written: no copy.
    assert_eq!(wrote(&notes), vec!["r".to_owned()]);
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
    assert!(w.fields("r").get("completedAt").is_none_or(Value::is_null));
    assert_eq!(w.fields("once")["start"]["date"], json!("2026-12-16"));
    assert_eq!(w.fields("done")["start"]["date"], json!("2026-12-16"));
    assert_eq!(w.fields("note")["start"]["date"], json!("2026-12-16"));
    let u = undoable(&notes);
    assert!(matches!(
        u.toast,
        Toast::Skipped {
            count: 1,
            next: Some(_)
        }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-16"));
    assert_eq!(w.fields("r")["repeat"]["freq"], json!("daily"));
}

#[test]
fn undo_of_a_skip_keeps_the_repeats_end_and_its_occurrence() {
    // The 31st: February has none, so the skip changes the rule too.
    let mut w = world(
        &[
            list("l1"),
            item(
                "m",
                "l1",
                &json!({ "start": { "date": "2027-01-31", "time": null },
                         "repeat": { "freq": "monthly", "interval": 1 },
                         "repeatEnd": { "until": "2027-12-31" } }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Skip {
        now: NOON,
        ids: vec!["m".into()],
    });
    assert_eq!(w.fields("m")["start"]["date"], json!("2027-02-28"));
    let moved = w.fields("m").get("occurrence").cloned();
    assert!(
        moved.as_ref().is_some_and(|o| !o.is_null()),
        "a skip counts the occurrence on"
    );
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("m")["start"]["date"], json!("2027-01-31"));
    assert_eq!(w.fields("m")["repeatEnd"]["until"], json!("2027-12-31"));
    assert_eq!(w.fields("m").get("occurrence").cloned(), moved);
}

#[test]
fn skip_with_nothing_to_skip_writes_nothing() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "once",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Skip {
        now: NOON,
        ids: vec!["once".into()],
    });
    assert!(wrote(&notes).is_empty());
    assert_eq!(w.fields("once")["start"]["date"], json!("2026-12-16"));
}

#[test]
fn delete_trashes_each_with_its_subtasks() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::Trash {
        now: NOON,
        ids: vec!["a".into(), "a1".into(), "b".into()],
    }));
    for id in ["a", "a1", "b"] {
        assert!(w.fields(id)["deletedAt"].is_string(), "{id}");
    }
    assert!(w.fields("c").get("deletedAt").is_none_or(Value::is_null));
}

/// The routines stored: their ids and fields.
fn routines(w: &World) -> Vec<(String, Value)> {
    let of = |r: &LocalRecord| {
        let p = r.payload.as_ref()?;
        (p["type"] == "habit").then(|| (r.id.clone(), p["fields"].clone()))
    };
    w.records.values().filter_map(of).collect()
}

// @feature:onboarding.guide
#[test]
fn a_task_done_often_becomes_a_routine_and_one_undo_takes_both_back() {
    let weekly = json!({ "freq": "weekly", "interval": 1, "days": [5, 1, 3] });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "title": "Run", "repeat": weekly })),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    // One that doesn't repeat like a routine stays.
    let notes = w.batch(BatchEvent::ToRoutine {
        now: NOON,
        id: "b".into(),
    });
    assert!(wrote(&notes).is_empty());
    assert!(routines(&w).is_empty());

    let notes = w.batch(BatchEvent::ToRoutine {
        now: NOON,
        id: "a".into(),
    });
    let u = undoable(&notes);
    assert_eq!(u.toast, Toast::RoutineMade);
    let made = routines(&w);
    let [(id, f)] = made.as_slice() else {
        panic!("{made:?}")
    };
    assert_eq!(f["name"], "Run");
    assert_eq!(f["kind"], "build");
    assert_eq!(f["startDate"], "2026-12-16");
    assert_eq!(
        f["often"],
        json!({ "type": "times", "per": "day", "count": 1, "days": [1, 3, 5] })
    );
    assert!(wrote(&notes).contains(id));
    for id in ["a", "a1"] {
        assert!(w.fields(id)["deletedAt"].is_string(), "{id}");
    }

    let notes = w.batch(BatchEvent::Undo {
        now: NOON,
        undo: u.undo,
    });
    assert!(wrote(&notes).contains(id));
    for id in ["a", "a1"] {
        assert!(w.fields(id)["deletedAt"].is_null(), "{id}");
    }
    assert!(routines(&w)[0].1["deletedAt"].is_string());
}

// @feature:onboarding.guide
#[test]
fn a_routine_stays_when_its_task_is_gone_for_good() {
    for (gone, stays) in [("a", true), ("a1", false)] {
        let daily = json!({ "freq": "daily", "interval": 1 });
        let mut w = world(
            &[
                list("l1"),
                item("a", "l1", &json!({ "repeat": daily })),
                item("a1", "l1", &json!({ "parent": "a" })),
            ],
            &json!("unset"),
        );
        let u = undoable(&w.batch(BatchEvent::ToRoutine {
            now: NOON,
            id: "a".into(),
        }));
        w.records.remove(gone);
        let notes = undo(&mut w, &u);
        let trashed = |f: &Value| f.get("deletedAt").is_some_and(Value::is_string);
        assert_eq!(!trashed(&routines(&w)[0].1), stays, "{gone}: {notes:?}");
        let other = if stays { "a1" } else { "a" };
        assert_eq!(trashed(&w.fields(other)), stays, "{other}");
    }
}

#[test]
fn a_task_that_cannot_be_trashed_leaves_no_routine() {
    let daily = json!({ "freq": "daily", "interval": 1 });
    let mut w = world(
        &[list("l1"), item("a", "l1", &json!({ "repeat": daily }))],
        &json!("unset"),
    );
    w.broken = Some("a");
    let notes = w.batch(BatchEvent::ToRoutine {
        now: NOON,
        id: "a".into(),
    });
    assert!(
        matches!(&notes[0], SyncOp::Done { error: Some(_), .. }),
        "{notes:?}"
    );
    assert!(routines(&w)[0].1["deletedAt"].is_string());
    assert!(w.fields("a").get("deletedAt").is_none_or(Value::is_null));
}

// @feature:tasks.delete
#[test]
fn the_trash_shows_trashed_tasks_and_restore_takes_each_out() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({ "title": "" })),
        ],
        &json!("unset"),
    );
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Trash,
    }));
    w.settle();
    let shown = |w: &World| match w.core.screen(&ScreenKey::Trash) {
        Some(Screen::Trash(b)) => b
            .tasks
            .iter()
            .map(|t| (t.id.clone(), t.title.clone(), t.list.clone(), t.days_left))
            .collect::<Vec<_>>(),
        other => panic!("{other:?}"),
    };
    assert!(shown(&w).is_empty());
    done_well(&w.batch(BatchEvent::Trash {
        now: NOON - 60_000,
        ids: vec!["a".into()],
    }));
    done_well(&w.batch(BatchEvent::Trash {
        now: NOON,
        ids: vec!["b".into()],
    }));
    let l1 = Some("l1".to_owned());
    let mut got = shown(&w);
    // Newest deletion first.
    assert_eq!(got[0].0, "b");
    got.sort();
    assert_eq!(
        got,
        [
            ("a".to_owned(), "a".to_owned(), l1.clone(), 30),
            ("a1".to_owned(), "a1".to_owned(), l1.clone(), 30),
            ("b".to_owned(), String::new(), l1.clone(), 30),
        ]
    );
    // Each alone, as the web's restore; one not in the trash stays as it is.
    let notes = w.batch(BatchEvent::Restore {
        now: NOON,
        ids: vec!["a".into(), "nope".into()],
    });
    assert_eq!(wrote(&notes), ["a"]);
    assert!(w.fields("a").get("deletedAt").is_none_or(Value::is_null));
    let left: Vec<String> = shown(&w).into_iter().map(|t| t.0).collect();
    assert!(
        !left.contains(&"a".to_owned()) && left.len() == 2,
        "{left:?}"
    );
}

/// A list like [`list`], with these fields set.
fn list_with(id: &str, fields: &Value) -> LocalRecord {
    let mut l = list(id);
    let f = l.payload.as_mut().unwrap()["fields"].as_object_mut();
    f.unwrap().extend(fields.as_object().unwrap().clone());
    l
}

const GONE: &str = "2026-12-15T09:00:00.000Z";

/// The Inbox `in`, the deleted list `l1` with the tasks, and `l2`, which isn't deleted.
fn list_in_the_trash(tasks: &[LocalRecord]) -> World {
    let mut all = vec![
        list_with("in", &json!({ "inbox": true })),
        list_with("l1", &json!({ "deletedAt": GONE })),
        list("l2"),
    ];
    all.extend(tasks.iter().cloned());
    world(&all, &json!("unset"))
}

fn restore(ids: &[&str]) -> BatchEvent {
    BatchEvent::Restore {
        now: NOON,
        ids: ids.iter().map(|&s| s.to_owned()).collect(),
    }
}

/// The task titled `title` in `list`.
fn titled(w: &World, list: &str, title: &str) -> Value {
    let all = in_list(w, list);
    let mut found = all.iter().filter(|f| f["title"] == title);
    let one = found
        .next()
        .unwrap_or_else(|| panic!("no {title}: {all:?}"));
    assert!(found.next().is_none(), "two of {title}: {all:?}");
    one.clone()
}

#[test]
fn a_task_restored_from_a_deleted_list_goes_to_the_inbox_and_says_so() {
    let mut w = list_in_the_trash(&[
        item("a", "l1", &json!({ "deletedAt": GONE, "section": "s1" })),
        item("a1", "l1", &json!({ "parent": "a" })),
        item("a2", "l1", &json!({ "parent": "a", "deletedAt": GONE })),
        item("b", "l1", &json!({ "deletedAt": GONE })),
    ]);
    let u = undoable(&w.batch(restore(&["a"])));
    let Toast::RestoredToInbox {
        count: 1,
        ref to,
        task: Some(ref there),
        from: Some(ref from),
    } = u.toast
    else {
        panic!("{:?}", u.toast);
    };
    assert_eq!((to.as_str(), from.as_str()), ("in", "a"));
    assert_eq!(field(&w, there, "title"), json!("a"));
    // Out of the trash, at the top of the Inbox; its subtasks came along, each in the trash or
    // not as it was.
    let a = titled(&w, "in", "a");
    for gone in ["deletedAt", "section", "parent"] {
        assert_eq!(a[gone], Value::Null, "{gone}");
    }
    assert_eq!(titled(&w, "in", "a1")["parent"], json!(there));
    assert_eq!(titled(&w, "in", "a1")["deletedAt"], Value::Null);
    assert_eq!(titled(&w, "in", "a2")["parent"], json!(there));
    assert_eq!(titled(&w, "in", "a2")["deletedAt"], json!(GONE));
    // The list stays deleted, with only what wasn't restored.
    assert_eq!(field(&w, "l1", "deletedAt"), json!(GONE));
    assert_eq!(in_list(&w, "l1").len(), 1);
    assert_eq!(titled(&w, "l1", "b")["deletedAt"], json!(GONE));

    // Undo: into the trash again, but the Inbox's, and no subtask is left loose there.
    let there = there.clone();
    done_well(&undo(&mut w, &u));
    assert!(field(&w, &there, "deletedAt").is_string());
    assert!(titled(&w, "in", "a1")["deletedAt"].is_string());
    assert_eq!(titled(&w, "in", "a1")["parent"], json!(there));
    assert_eq!(titled(&w, "in", "a2")["deletedAt"], json!(GONE));
    assert_eq!(in_list(&w, "l1").len(), 1);
}

#[test]
fn restored_together_a_parent_takes_its_subtasks_along_once() {
    let mut w = list_in_the_trash(&[
        item("a", "l1", &json!({ "deletedAt": GONE })),
        item("a1", "l1", &json!({ "parent": "a", "deletedAt": GONE })),
        item("c", "l2", &json!({ "deletedAt": GONE })),
    ]);
    // The subtask named first, and one whose list is still there.
    let u = undoable(&w.batch(restore(&["a1", "c", "a"])));
    assert!(
        matches!(u.toast, Toast::RestoredToInbox { count: 2, .. }),
        "{:?}",
        u.toast
    );
    assert_eq!(in_list(&w, "in").len(), 2);
    let a1 = titled(&w, "in", "a1");
    assert_eq!(a1["deletedAt"], Value::Null);
    let parent = a1["parent"].as_str().unwrap();
    assert_eq!(field(&w, parent, "title"), json!("a"));
    assert_eq!(field(&w, parent, "deletedAt"), Value::Null);
    assert_eq!(field(&w, "c", "deletedAt"), Value::Null);
    assert_eq!(in_list(&w, "l2").len(), 1);
}

/// Three tasks restored into the Inbox from a deleted list, the Undo of it, and their IDs there.
fn three_in_the_inbox() -> (World, Undoable, [String; 3]) {
    let gone = json!({ "deletedAt": GONE });
    let mut w = list_in_the_trash(&["a", "b", "c"].map(|id| item(id, "l1", &gone)));
    let u = undoable(&w.batch(restore(&["a", "b", "c"])));
    let ids = ["a", "b", "c"].map(|title| {
        let there = w.records.values().find(|r| {
            r.space_id == "in" && r.payload.as_ref().unwrap()["fields"]["title"] == title
        });
        there.unwrap().id.clone()
    });
    (w, u, ids)
}

#[test]
fn undo_of_a_restore_to_the_inbox_takes_back_those_that_are_left() {
    for gone in 0..3 {
        let (mut w, u, ids) = three_in_the_inbox();
        // Deleted for good on another device since.
        w.records.remove(&ids[gone]);
        done_well(&undo(&mut w, &u));
        for (i, id) in ids.iter().enumerate() {
            if i == gone {
                assert!(!w.records.contains_key(id));
            } else {
                assert!(field(&w, id, "deletedAt").is_string(), "{i} without {gone}");
            }
        }
    }
}

#[test]
fn undo_of_a_restore_to_the_inbox_says_so_when_none_is_left() {
    let (mut w, u, ids) = three_in_the_inbox();
    for id in &ids {
        w.records.remove(id);
    }
    let (_, error) = ended(&undo(&mut w, &u));
    assert!(error.is_some_and(|e| e.starts_with("No item")));
}

#[test]
fn undo_of_a_restore_to_the_inbox_stops_at_one_that_cant_be_written() {
    let (mut w, u, ids) = three_in_the_inbox();
    w.records.remove(&ids[0]);
    // There but it can't be read, which isn't gone for good.
    let kept = w.records[&ids[1]].clone();
    w.records.get_mut(&ids[1]).unwrap().payload = None;
    assert!(ended(&undo(&mut w, &u)).1.is_some());
    // Once it can be read again, a second tap does the rest.
    w.records.insert(ids[1].clone(), kept);
    done_well(&undo(&mut w, &u));
    for id in &ids[1..] {
        assert!(field(&w, id, "deletedAt").is_string(), "{id}");
    }
}

#[test]
fn a_subtask_restored_alone_from_a_deleted_list_is_a_task_of_the_inbox() {
    let mut w = list_in_the_trash(&[
        item("a", "l1", &json!({ "deletedAt": GONE })),
        item("a1", "l1", &json!({ "parent": "a", "deletedAt": GONE })),
    ]);
    undoable(&w.batch(restore(&["a1"])));
    assert_eq!(titled(&w, "in", "a1")["parent"], Value::Null);
    assert_eq!(titled(&w, "l1", "a")["deletedAt"], json!(GONE));
}

#[test]
fn without_an_inbox_a_task_of_a_deleted_list_stays_in_the_trash() {
    for inbox in [None, Some(json!({ "inbox": true, "deletedAt": GONE }))] {
        let mut all = vec![
            list_with("l1", &json!({ "deletedAt": GONE })),
            item("a", "l1", &json!({ "deletedAt": GONE })),
        ];
        all.extend(inbox.map(|f| list_with("in", &f)));
        let mut w = world(&all, &json!("unset"));
        let before = w.records.clone();
        let (undo, error) = ended(&w.batch(restore(&["a"])));
        assert_eq!(undo, None);
        assert!(error.is_some_and(|e| e.contains("No Inbox")));
        assert_eq!(in_list(&w, "l1").len(), 1);
        assert_eq!(field(&w, "a", "deletedAt"), json!(GONE));
        assert_eq!(w.records.len(), before.len());
    }
}

#[test]
fn a_restore_that_fails_after_one_in_its_own_list_says_so() {
    let mut w = list_in_the_trash(&[
        item("c", "l2", &json!({ "deletedAt": GONE })),
        item("b", "l1", &json!({ "deletedAt": GONE })),
    ]);
    w.broken = Some("b");
    let (undo, error) = ended(&w.batch(restore(&["c", "b"])));
    assert_eq!(undo, None);
    assert!(error.is_some());
    assert_eq!(field(&w, "c", "deletedAt"), Value::Null);
}

#[test]
fn the_toast_names_the_id_the_restore_was_asked_for_by() {
    // Another device moved it since the card was opened.
    let mut w = list_in_the_trash(&[item(
        "a",
        "l1",
        &json!({ "deletedAt": GONE, "formerIds": ["old"] }),
    )]);
    let u = undoable(&w.batch(restore(&["old"])));
    let Toast::RestoredToInbox { from, task, .. } = u.toast else {
        panic!("{:?}", u.toast);
    };
    assert_eq!(from.as_deref(), Some("old"));
    assert_eq!(field(&w, &task.unwrap(), "title"), json!("a"));
}

#[test]
fn a_restore_to_the_inbox_that_fails_midway_keeps_what_it_did() {
    let mut w = list_in_the_trash(&[
        item("a", "l1", &json!({ "deletedAt": GONE })),
        item("b", "l1", &json!({ "deletedAt": GONE })),
        item("c", "l1", &json!({ "deletedAt": GONE })),
    ]);
    w.broken = Some("b");
    let (undo, error) = ended(&w.batch(restore(&["a", "b", "c"])));
    assert_eq!(error, None);
    assert!(matches!(
        undo.unwrap().toast,
        Toast::RestoredToInbox { count: 1, .. }
    ));
    assert_eq!(titled(&w, "in", "a")["deletedAt"], Value::Null);
    // Nothing doubled: the others are where they were, and only there.
    assert_eq!(in_list(&w, "in").len(), 1);
    assert_eq!(in_list(&w, "l1").len(), 2);
}

#[test]
fn the_restored_to_inbox_toast_as_json() {
    let toast = Toast::RestoredToInbox {
        count: 1,
        to: "in".into(),
        task: Some("a".into()),
        from: Some("b".into()),
    };
    assert_eq!(
        serde_json::to_value(toast).unwrap(),
        json!({ "kind": "restoredToInbox", "count": 1, "to": "in", "task": "a", "from": "b" })
    );
}

#[test]
fn date_sets_the_start_keeping_each_ones_time_and_a_new_time_gets_the_automatic_reminder() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:30" } }),
            ),
            item(
                "b",
                "l1",
                &json!({ "snoozedUntil": "2026-12-17T08:00:00.000Z" }),
            ),
        ],
        &json!(15),
    );
    done_well(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        start: Some(json!({ "date": "2026-12-20", "time": null })),
    }));
    assert_eq!(
        w.fields("a")["start"],
        json!({ "date": "2026-12-20", "time": "09:30" })
    );
    // It had its time already: no automatic reminder (only a task that gets one does).
    assert!(
        w.fields("a")
            .get("reminders")
            .is_none_or(|r| r == &json!([]))
    );
    assert_eq!(
        w.fields("b")["start"],
        json!({ "date": "2026-12-20", "time": null })
    );
    assert!(w.fields("b")["snoozedUntil"].is_null());
    done_well(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["b".into()],
        start: Some(json!({ "date": "2026-12-21", "time": "18:00" })),
    }));
    assert_eq!(w.fields("b")["reminders"], json!([15]));
    done_well(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: None,
    }));
    assert!(w.fields("a")["start"].is_null());
}

#[test]
fn a_start_in_days_is_today_plus_them_keeping_the_time() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:30" } }),
            ),
            item("b", "l1", &json!({})),
        ],
        &json!(15),
    );
    done_well(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: Some(json!({ "days": 0 })),
    }));
    assert_eq!(
        w.fields("a")["start"],
        json!({ "date": "2026-12-16", "time": "09:30" })
    );
    done_well(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["b".into()],
        start: Some(json!({ "days": 1 })),
    }));
    assert_eq!(
        w.fields("b")["start"],
        json!({ "date": "2026-12-17", "time": null })
    );
}

#[test]
fn the_event_as_json() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "trash", "now": 1, "ids": ["a"] }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Trash {
            now: 1,
            ids: vec!["a".into()]
        })
    );
}

#[test]
fn the_screens_follow_what_it_wrote() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let key = ScreenKey::Selection {
        ids: vec!["a".into(), "a1".into(), "b".into()],
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let ids = |w: &World| match w.core.screen(&key) {
        Some(Screen::Selection(s)) => s.ids.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(ids(&w), ["a", "a1", "b"]);
    let notes = w.batch(BatchEvent::Trash {
        now: NOON,
        ids: vec!["a".into()],
    });
    assert_eq!(wrote(&notes), ["a", "a1"]);
    assert_eq!(ids(&w), ["b"]);
}

#[test]
fn a_second_done_while_the_first_runs_skips_its_tasks() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "r",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null },
                         "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    // Both sent before the store answered the first (a double tap).
    for _ in 0..2 {
        w.event(Event::Batch(BatchEvent::Complete {
            now: NOON,
            ids: vec!["r".into()],
        }));
    }
    w.settle();
    let written: Vec<Vec<String>> = w
        .notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Batch { ids, .. },
                error: None,
            } => Some(ids.clone()),
            _ => None,
        })
        .collect();
    // One wrote the task and its completed copy; the other (done first: it waited on nothing)
    // nothing.
    assert_eq!(written.len(), 2, "{:?}", w.notes);
    let (wrote, skipped): (Vec<_>, Vec<_>) = written.iter().partition(|ids| !ids.is_empty());
    assert_eq!((wrote.len(), skipped.len()), (1, 1));
    assert_eq!(wrote[0].len(), 2);
    assert_eq!(wrote[0][0], "r");
    assert!(w.records.contains_key(&wrote[0][1]));
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
}

/// The ids the batch's Done names.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Batch { ids, .. },
                error: None,
            } => Some(ids.clone()),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{notes:?}"))
}

fn move_to(list: &str, section: Option<&str>, ids: &[&str]) -> BatchEvent {
    BatchEvent::Move {
        now: NOON,
        ids: ids.iter().map(|&id| id.to_owned()).collect(),
        list_id: list.into(),
        section: section.map(str::to_owned),
        notebook: false,
        members: None,
    }
}

#[test]
fn move_within_the_list_changes_the_section_and_the_subtasks_follow() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("c", "l1", &json!({ "section": "s1" })),
        ],
        &json!("unset"),
    );
    let notes = w.batch(move_to("l1", Some("s1"), &["a", "c"]));
    done_well(&notes);
    assert_eq!(w.fields("a")["section"], json!("s1"));
    assert_eq!(w.fields("a1")["section"], json!("s1"));
    // Already there: not written.
    assert_eq!(wrote(&notes), ["a", "a1"]);
    let notes = w.batch(move_to("l1", None, &["a"]));
    assert!(w.fields("a")["section"].is_null());
    assert!(w.fields("a1")["section"].is_null());
    assert_eq!(wrote(&notes), ["a", "a1"]);
}

#[test]
fn move_to_another_list_copies_each_with_its_subtasks() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s2", "l2"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
            item("x", "l2", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = w.batch(move_to("l2", Some("s2"), &["a", "a1", "b", "x"]));
    done_well(&notes);
    // The originals are gone; x was in l2 and goes into the section only.
    for id in ["a", "a1", "b"] {
        assert!(!w.records.contains_key(id), "{id}");
    }
    assert_eq!(w.fields("x")["section"], json!("s2"));
    let in_l2 = |w: &World, title: &str| -> (String, Value) {
        let r = w
            .records
            .values()
            .find(|r| {
                r.space_id == "l2"
                    && r.payload
                        .as_ref()
                        .and_then(|p| p.get("fields"))
                        .is_some_and(|f| f.get("title") == Some(&json!(title)))
            })
            .unwrap_or_else(|| panic!("no {title} in l2"));
        (r.id.clone(), w.fields(&r.id))
    };
    let (a, fa) = in_l2(&w, "a");
    let (_, fa1) = in_l2(&w, "a1");
    let (_, fb) = in_l2(&w, "b");
    assert_eq!(fa["section"], json!("s2"));
    assert_eq!(fb["section"], json!("s2"));
    // The subtask is under its parent's copy, in its section.
    assert_eq!(fa1["parent"], json!(a));
    assert_eq!(fa1["section"], json!("s2"));
    // The originals and their copies, then x.
    let ids = wrote(&notes);
    assert_eq!(ids.len(), 7, "{ids:?}");
    for id in ["a", "a1", "b", "x"] {
        assert!(ids.iter().any(|i| i == id), "{id}");
    }
}

#[test]
fn a_moves_undo_puts_a_picked_grandchild_back_in_its_section() {
    let at = |parent: Value| json!({ "section": "s1", "parent": parent });
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            section("s2", "l1"),
            item("a", "l1", &at(Value::Null)),
            item("b", "l1", &at(json!("a"))),
            item("c", "l1", &at(json!("b"))),
        ],
        &json!("unset"),
    );
    let (undo, _) = ended(&w.batch(move_to("l1", Some("s2"), &["a", "c"])));
    for id in ["a", "b", "c"] {
        assert_eq!(w.fields(id)["section"], json!("s2"), "{id}");
    }
    done_well(&w.batch(BatchEvent::Undo {
        now: NOON,
        undo: undo.unwrap().undo,
    }));
    for id in ["a", "b", "c"] {
        assert_eq!(w.fields(id)["section"], json!("s1"), "{id}");
    }
}

#[test]
fn a_moves_undo_leaves_out_a_list_that_is_gone_and_takes_back_the_rest() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            list("l3"),
            item("a", "l1", &json!({})),
            item("b", "l2", &json!({})),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(move_to("l3", None, &["a", "b", "c"])));
    // The user was removed from it meanwhile.
    w.records.remove("l2");
    done_well(&undo(&mut w, &u));
    let mut now: Vec<(String, String)> = w
        .records
        .values()
        .filter_map(|r| {
            let title = r.payload.as_ref()?.get("fields")?.get("title")?.as_str()?;
            Some((title.to_owned(), r.space_id.clone()))
        })
        .collect();
    now.sort();
    let at = |t: &str, l: &str| (t.to_owned(), l.to_owned());
    assert_eq!(now, [at("a", "l1"), at("b", "l3"), at("c", "l1")]);
}

/// Three tasks, `b` one no write goes through for.
fn with_a_broken_one() -> World {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    w.broken = Some("b");
    w
}

/// The Undo a bulk action ended with, and its error.
fn ended(notes: &[SyncOp]) -> (Option<Undoable>, Option<String>) {
    notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Batch { undo, .. },
                error,
            } => Some((undo.clone(), error.clone())),
            _ => None,
        })
        .unwrap()
}

#[test]
fn an_action_that_fails_midway_keeps_the_undo_of_what_it_did() {
    let ids = |ids: &[&str]| ids.iter().map(|&s| s.to_owned()).collect::<Vec<_>>();
    let now = NOON;
    let all = ids(&["a", "b", "c"]);
    let actions = [
        BatchEvent::Complete {
            now,
            ids: all.clone(),
        },
        BatchEvent::WontDo {
            now,
            ids: all.clone(),
            series: false,
        },
        BatchEvent::Trash {
            now,
            ids: all.clone(),
        },
        move_to("l2", None, &["a", "b", "c"]),
    ];
    for action in actions {
        let mut w = with_a_broken_one();
        let before = in_list(&w, "l1");
        let (undo, error) = ended(&w.batch(action.clone()));
        assert_eq!(error, None, "{action:?}");
        let undo = undo.unwrap_or_else(|| panic!("no Undo: {action:?}"));
        let count = serde_json::to_value(&undo.toast).unwrap();
        assert!(count.to_string().contains(r#""count":1"#), "{count}");
        // It stopped at b: that one and c are as they were.
        for id in ["b", "c"] {
            assert_eq!(w.fields(id)["completedAt"], Value::Null, "{action:?}");
            assert_eq!(w.fields(id)["deletedAt"], Value::Null, "{action:?}");
        }
        w.broken = None;
        done_well(&w.batch(BatchEvent::Undo {
            now,
            undo: undo.undo,
        }));
        assert!(in_list(&w, "l2").is_empty(), "{action:?}");
        let after = in_list(&w, "l1");
        assert_eq!(after.len(), before.len(), "{action:?}");
        for f in &after {
            assert_eq!(f["completedAt"], Value::Null, "{action:?}");
            assert_eq!(f["deletedAt"], Value::Null, "{action:?}");
        }
    }
}

#[test]
fn an_action_whose_first_task_fails_says_so_and_offers_no_undo() {
    let mut w = with_a_broken_one();
    let (undo, error) = ended(&w.batch(move_to("l2", None, &["b", "a"])));
    assert_eq!(undo, None);
    assert!(error.is_some_and(|e| e.contains("disk full")));
    assert!(in_list(&w, "l2").is_empty());
}

#[test]
fn moved_into_a_notebook_tasks_and_their_subtasks_become_notes() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({ "kind": "note" })),
        ],
        &json!("unset"),
    );
    let mut e = move_to("l2", None, &["a", "b"]);
    if let BatchEvent::Move { notebook, .. } = &mut e {
        *notebook = true;
    }
    // Its toast says so: the card that follows the task shows a note.
    let u = undoable(&w.batch(e));
    assert!(matches!(u.toast, Toast::Moved { notebook: true, .. }));
    let moved = in_list(&w, "l2");
    assert_eq!(moved.len(), 3);
    for f in &moved {
        assert_eq!(f["kind"], json!("note"), "{f}");
    }
}

// A list that's a notebook by the view type the user picked on another device (6zRmgfRH) is one
// here too, whatever this device's own looks say: what moves there is notes, and the toast says
// so (the card that follows the task shows a note).
// @feature:views.layout-sync
#[test]
fn moved_into_a_list_picked_as_a_notebook_elsewhere_tasks_become_notes() {
    let id_key = derive_id_key(&MASTER).unwrap();
    let picked = LocalRecord {
        id: record_ids::list_layout(id_key.as_slice(), "l2").unwrap(),
        space_id: "u1".into(),
        key_id: "master".into(),
        payload: json!({ "type": "listLayout", "schema": 4, "t": "00000000100aadev2",
                         "fields": { "list": "l2", "layout": "notebook" } })
        .as_object()
        .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    };
    let mut w = world(
        &[list("l1"), list("l2"), item("a", "l1", &json!({})), picked],
        &json!("unset"),
    );
    w.settle();
    // This device's looks don't make l2 a notebook (`notebook: false`).
    let u = undoable(&w.batch(move_to("l2", None, &["a"])));
    assert!(matches!(u.toast, Toast::Moved { notebook: true, .. }));
    let moved = in_list(&w, "l2");
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0]["kind"], json!("note"));
}

#[test]
fn moved_to_a_shared_list_an_assignee_who_isnt_a_member_is_dropped() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({ "assignee": "u2", "assignedBy": "u1" })),
            item("b", "l1", &json!({ "assignee": "u3", "assignedBy": "u1" })),
        ],
        &json!("unset"),
    );
    // l2 is shared with u3.
    w.meta.insert(
        "spaces".into(),
        json!([{ "id": "l2", "kind": "list", "role": "owner", "members": 2 }]).to_string(),
    );
    let mut e = move_to("l2", None, &["a", "b"]);
    if let BatchEvent::Move { members, .. } = &mut e {
        *members = Some(vec!["u1".into(), "u3".into()]);
    }
    done_well(&w.batch(e));
    let mut assignees: Vec<Value> = in_list(&w, "l2")
        .iter()
        .map(|f| f.get("assignee").cloned().unwrap_or(Value::Null))
        .collect();
    assignees.sort_by_key(Value::is_null);
    assert_eq!(assignees, [json!("u3"), Value::Null]);
}

/// Tasks a (assigned to u2) and b (to u3) in l1, and l2 to move them to.
fn assigned() -> World {
    world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({ "assignee": "u2", "assignedBy": "u1" })),
            item("b", "l1", &json!({ "assignee": "u3", "assignedBy": "u1" })),
        ],
        &json!("unset"),
    )
}

/// The last pull saw l2 with `members` people.
fn l2_has(w: &mut World, members: u32) {
    w.meta.insert(
        "spaces".into(),
        json!([{ "id": "l2", "kind": "list", "role": "owner", "members": members }]).to_string(),
    );
}

/// The assignees of the tasks in l2, the assigned first.
fn assignees_in_l2(w: &World) -> Vec<Value> {
    let mut out: Vec<Value> = in_list(w, "l2")
        .iter()
        .map(|f| f.get("assignee").cloned().unwrap_or(Value::Null))
        .collect();
    out.sort_by_key(Value::is_null);
    out
}

fn people(ids: &[&str]) -> Value {
    let p: Vec<Value> = ids
        .iter()
        .map(|id| json!({ "id": id, "email": null, "publicKey": "" }))
        .collect();
    json!({ "members": p, "invited": [] })
}

#[test]
fn moved_without_members_to_a_shared_list_the_core_fetches_them_first() {
    let mut w = assigned();
    l2_has(&mut w, 2);
    w.members = (200, people(&["u1", "u3"]));
    done_well(&w.batch(move_to("l2", None, &["a", "b"])));
    assert_eq!(w.asked, 1);
    assert_eq!(assignees_in_l2(&w), [json!("u3"), Value::Null]);
}

#[test]
fn a_shared_lists_members_fetched_once_are_kept_for_the_next_move() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({ "assignee": "u3", "assignedBy": "u1" })),
            item("b", "l1", &json!({ "assignee": "u3", "assignedBy": "u1" })),
        ],
        &json!("unset"),
    );
    l2_has(&mut w, 2);
    w.members = (200, people(&["u1", "u3"]));
    done_well(&w.batch(move_to("l2", None, &["a"])));
    // Offline now: the members kept still hold.
    w.members = (503, json!({}));
    done_well(&w.batch(move_to("l2", None, &["b"])));
    assert_eq!(w.asked, 1);
    assert_eq!(assignees_in_l2(&w), [json!("u3"), json!("u3")]);
}

#[test]
fn moved_to_a_list_that_isnt_shared_assignees_are_dropped_without_asking() {
    let mut w = assigned();
    // Not in the last pull (never synced, or no account), then only the user's own.
    done_well(&w.batch(move_to("l2", None, &["a"])));
    l2_has(&mut w, 1);
    done_well(&w.batch(move_to("l2", None, &["b"])));
    assert_eq!(w.asked, 0);
    assert_eq!(assignees_in_l2(&w), [Value::Null, Value::Null]);
}

#[test]
fn within_a_shared_list_a_move_needs_no_members() {
    let mut w = world(
        &[
            list("l2"),
            section("s2", "l2"),
            item("a", "l2", &json!({ "assignee": "u3" })),
        ],
        &json!("unset"),
    );
    l2_has(&mut w, 2);
    done_well(&w.batch(move_to("l2", Some("s2"), &["a"])));
    assert_eq!(w.asked, 0);
    assert_eq!(w.fields("a")["assignee"], json!("u3"));
}

#[test]
fn a_shared_lists_members_that_cant_be_fetched_stop_the_move() {
    let mut w = assigned();
    l2_has(&mut w, 2);
    let notes = w.batch(move_to("l2", None, &["a", "b"]));
    assert_eq!(w.asked, 1);
    let failed = notes.iter().any(|n| {
        matches!(n, SyncOp::Done { call: Call::Batch { ids, .. }, error: Some(_) } if ids.is_empty())
    });
    assert!(failed, "{notes:?}");
    // Nothing moved.
    assert!(in_list(&w, "l2").is_empty());
    assert_eq!(in_list(&w, "l1").len(), 2);
}

#[test]
fn a_picked_grandchild_goes_along_and_the_rest_still_moves() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("g", "l1", &json!({ "parent": "a1" })),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(move_to("l2", None, &["a", "g", "b"])));
    assert_eq!(in_list(&w, "l2").len(), 4);
    assert!(in_list(&w, "l1").is_empty());
}

/// The tasks stored in `list`, their fields.
fn in_list(w: &World, list: &str) -> Vec<Value> {
    w.records
        .values()
        .filter(|r| r.space_id == list && r.payload.as_ref().is_some_and(|p| p["type"] == "item"))
        .map(|r| w.fields(&r.id))
        .collect()
}

#[test]
fn the_move_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "batch", "event": "move", "now": 1, "ids": ["a"], "listId": "l2"
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Move {
            now: 1,
            ids: vec!["a".into()],
            list_id: "l2".into(),
            section: None,
            notebook: false,
            members: None,
        })
    );
}

fn pin(ids: &[&str]) -> BatchEvent {
    BatchEvent::Pin {
        now: NOON,
        ids: ids.iter().map(|&s| s.into()).collect(),
    }
}

fn pinned_at(w: &World, id: &str) -> Value {
    w.fields(id).get("pinnedAt").cloned().unwrap_or(Value::Null)
}

#[test]
fn pin_pins_them_all_when_some_arent_pinned() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "b",
                "l1",
                &json!({ "pinnedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = w.batch(pin(&["a", "b"]));
    done_well(&notes);
    assert_eq!(wrote(&notes), vec!["a".to_owned(), "b".to_owned()]);
    for id in ["a", "b"] {
        let at = pinned_at(&w, id);
        assert!(at.as_str().is_some_and(|s| s.ends_with('Z')), "{id}: {at}");
        assert_ne!(at, json!("2026-01-01T00:00:00.000Z"), "{id}");
    }
    assert_eq!(pinned_at(&w, "c"), Value::Null);
}

#[test]
fn pin_unpins_them_when_every_one_is_pinned() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "pinnedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item(
                "b",
                "l1",
                &json!({ "pinnedAt": "2026-01-02T00:00:00.000Z" }),
            ),
            item(
                "c",
                "l1",
                &json!({ "pinnedAt": "2026-01-03T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(pin(&["a", "b"])));
    assert_eq!(pinned_at(&w, "a"), Value::Null);
    assert_eq!(pinned_at(&w, "b"), Value::Null);
    assert_eq!(pinned_at(&w, "c"), json!("2026-01-03T00:00:00.000Z"));
}

#[test]
fn a_trashed_one_counts_for_nothing_in_pin() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "pinnedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item(
                "gone",
                "l1",
                &json!({ "deletedAt": "2026-01-01T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(pin(&["a", "gone"]));
    // The one still there is pinned: Pin unpins it, and the trashed one isn't written.
    assert_eq!(wrote(&notes), vec!["a".to_owned()]);
    assert_eq!(pinned_at(&w, "a"), Value::Null);
}

#[test]
fn priority_sets_it_on_each() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "priority": 1 })),
            item(
                "b",
                "l1",
                &json!({ "completedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item("c", "l1", &json!({ "priority": 2 })),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        priority: 3,
    }));
    assert_eq!(w.fields("a")["priority"], json!(3));
    assert_eq!(w.fields("b")["priority"], json!(3));
    assert_eq!(w.fields("c")["priority"], json!(2));
    done_well(&w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec!["a".into()],
        priority: 0,
    }));
    assert_eq!(w.fields("a")["priority"], json!(0));
}

#[test]
fn the_pin_and_priority_events_as_json() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "pin", "now": 1, "ids": ["a"] }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Pin {
            now: 1,
            ids: vec!["a".into()]
        })
    );
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "priority", "now": 1, "ids": ["a"], "priority": 2 }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Priority {
            now: 1,
            ids: vec!["a".into()],
            priority: 2
        })
    );
}

fn turn(kind: ItemKind, ids: &[&str], notebooks: &[&str]) -> BatchEvent {
    BatchEvent::Kind {
        now: NOON,
        ids: ids.iter().map(|&s| s.into()).collect(),
        kind,
        notebooks: notebooks.iter().map(|&s| s.into()).collect(),
    }
}

fn kind_of(w: &World, id: &str) -> Value {
    w.fields(id).get("kind").cloned().unwrap_or(Value::Null)
}

#[test]
fn open_tasks_turn_into_notes_done_ones_and_notes_stay() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "b",
                "l1",
                &json!({ "completedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item("n", "l1", &json!({ "kind": "note" })),
            item("x", "l1", &json!({ "kind": "event" })),
        ],
        &json!("unset"),
    );
    let notes = w.batch(turn(ItemKind::Note, &["a", "b", "n", "x"], &[]));
    done_well(&notes);
    assert_eq!(wrote(&notes), vec!["a".to_owned()]);
    assert_eq!(kind_of(&w, "a"), json!("note"));
    assert_eq!(kind_of(&w, "b"), json!("task"));
    // A kind this version doesn't know isn't touched.
    assert_eq!(kind_of(&w, "x"), json!("event"));
}

#[test]
fn notes_turn_into_tasks_except_in_a_notebook() {
    let mut w = world(
        &[
            list("l1"),
            list("book"),
            item("n", "l1", &json!({ "kind": "note" })),
            item("m", "book", &json!({ "kind": "note" })),
            item("t", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = w.batch(turn(ItemKind::Task, &["n", "m", "t"], &["book"]));
    assert_eq!(wrote(&notes), vec!["n".to_owned()]);
    assert_eq!(kind_of(&w, "n"), json!("task"));
    assert_eq!(kind_of(&w, "m"), json!("note"));
}

#[test]
fn the_kind_event_as_json() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "kind", "now": 1, "ids": ["a"], "kind": "note" }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Kind {
            now: 1,
            ids: vec!["a".into()],
            kind: ItemKind::Note,
            notebooks: Vec::new(),
        })
    );
}

fn when(ids: &[&str], edit: &Value) -> BatchEvent {
    let mut e = json!({ "event": "when", "now": NOON, "ids": ids });
    e.as_object_mut()
        .unwrap()
        .extend(edit.as_object().unwrap().clone());
    serde_json::from_value(e).unwrap()
}

#[test]
fn when_a_day_is_picked_each_keeps_its_own_time() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:30" }, "reminders": [0] }),
            ),
            item("b", "l1", &json!({})),
            item(
                "c",
                "l1",
                &json!({ "start": { "date": "2026-12-11", "time": null } }),
            ),
        ],
        &json!(15),
    );
    let notes = w.batch(when(
        &["a", "b"],
        &json!({ "edit": "start", "date": "2026-12-24" }),
    ));
    done_well(&notes);
    assert_eq!(wrote(&notes), vec!["a".to_owned(), "b".to_owned()]);
    assert_eq!(
        w.fields("a")["start"],
        json!({ "date": "2026-12-24", "time": "09:30" })
    );
    assert_eq!(
        w.fields("b")["start"],
        json!({ "date": "2026-12-24", "time": null })
    );
    assert_eq!(
        w.fields("c")["start"],
        json!({ "date": "2026-12-11", "time": null })
    );
}

#[test]
fn when_a_time_and_a_deadline_go_to_each() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-20", "time": null }, "reminders": [] }),
            ),
            item(
                "b",
                "l1",
                &json!({ "start": { "date": "2026-12-22", "time": null }, "reminders": [] }),
            ),
        ],
        &json!(15),
    );
    done_well(&w.batch(when(
        &["a", "b"],
        &json!({ "edit": "time", "which": "start", "time": "18:00" }),
    )));
    assert_eq!(
        w.fields("a")["start"],
        json!({ "date": "2026-12-20", "time": "18:00" })
    );
    assert_eq!(
        w.fields("b")["start"],
        json!({ "date": "2026-12-22", "time": "18:00" })
    );
    // A time gets the automatic reminder.
    assert_eq!(w.fields("a")["reminders"], json!([15]));
    done_well(&w.batch(when(
        &["a", "b"],
        &json!({ "edit": "deadline", "date": "2026-12-31" }),
    )));
    for id in ["a", "b"] {
        assert_eq!(
            w.fields(id)["deadline"]["date"],
            json!("2026-12-31"),
            "{id}"
        );
    }
}

// @feature:tasks.date-picker-type
#[test]
fn when_typed_text_sets_what_it_reads_as_on_each() {
    let start = |date: &str| json!({ "start": { "date": date, "time": null } });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &start("2026-12-20")),
            item("b", "l1", &json!({ "someday": true })),
        ],
        &json!("unset"),
    );
    let typed = |text: &str| when(&["a", "b"], &json!({ "edit": "typed", "text": text }));
    let notes = w.batch(typed("tomorrow 3pm"));
    done_well(&notes);
    assert_eq!(wrote(&notes), vec!["a".to_owned(), "b".to_owned()]);
    for id in ["a", "b"] {
        let f = w.fields(id);
        assert_eq!(f["start"], json!({ "date": "2026-12-17", "time": "15:00" }));
        assert_ne!(f["someday"], json!(true));
    }
    // One Undo puts back each one's own.
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("a")["start"], start("2026-12-20")["start"]);
    assert_eq!(w.fields("b")["someday"], json!(true));
    // Not all date: nothing changes.
    nothing_to_do(&w.batch(typed("tomorrow 3pm please")));
    assert_eq!(w.fields("a")["start"], start("2026-12-20")["start"]);
}

// @feature:tasks.date-picker-type
#[test]
fn when_a_typed_repeat_goes_to_each_and_undo_puts_a_repeating_ones_own_back() {
    let monthly = json!({
        "start": { "date": "2026-12-20", "time": null },
        "repeat": { "freq": "monthly", "interval": 1 },
        "repeatEnd": { "until": "2027-12-31" }
    });
    let mut w = world(
        &[
            list("l1"),
            item("r", "l1", &monthly),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = w.batch(when(
        &["r", "b"],
        &json!({ "edit": "typed", "text": "every monday" }),
    ));
    done_well(&notes);
    for id in ["r", "b"] {
        assert_eq!(w.fields(id)["repeat"]["freq"], json!("weekly"), "{id}");
    }
    done_well(&undo(&mut w, &undoable(&notes)));
    for key in ["start", "repeat", "repeatEnd"] {
        assert_eq!(w.fields("r")[key], monthly[key], "{key}");
    }
    assert_eq!(w.fields("b")["repeat"], Value::Null);
}

#[test]
fn when_someday_and_its_undo_keep_when_a_repeat_ends() {
    let monthly = json!({
        "start": { "date": "2026-12-20", "time": null },
        "repeat": { "freq": "monthly", "interval": 1 },
        "repeatEnd": { "until": "2027-12-31" }
    });
    for edit in ["someday", "noStart", "clear"] {
        let mut w = world(
            &[
                list("l1"),
                item("r", "l1", &monthly),
                item(
                    "b",
                    "l1",
                    &json!({ "start": { "date": "2026-12-21", "time": null } }),
                ),
            ],
            &json!("unset"),
        );
        let notes = w.batch(when(&["r", "b"], &json!({ "edit": edit })));
        done_well(&notes);
        assert_eq!(w.fields("r")["repeat"], Value::Null, "{edit}");
        done_well(&undo(&mut w, &undoable(&notes)));
        for key in ["start", "repeat", "repeatEnd"] {
            assert_eq!(w.fields("r")[key], monthly[key], "{edit}: {key}");
        }
    }
}

#[test]
fn when_clear_takes_every_date_away() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-20", "time": null }, "deadline": { "date": "2026-12-31", "time": null } }),
            ),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    done_well(&w.batch(when(&["a", "b"], &json!({ "edit": "clear" }))));
    assert!(w.fields("a")["start"].is_null());
    assert!(w.fields("a")["deadline"].is_null());
    assert!(w.fields("b").get("start").is_none_or(Value::is_null));
}

// Undo (YAFjltcK): each action keeps its inverse, as the web's toasts' Undo puts it back
// (`actions.svelte.ts` `toggle`/`remove`/`move`, `batch.svelte.ts`).

/// The toast and Undo the batch ended with.
fn undoable(notes: &[SyncOp]) -> Undoable {
    notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Batch { undo, .. },
                error: None,
            } => undo.clone(),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no undo: {notes:?}"))
}

fn undo(w: &mut World, u: &Undoable) -> Vec<SyncOp> {
    let notes = w.batch(BatchEvent::Undo {
        now: NOON,
        undo: u.undo,
    });
    // Its end names the Undo it answers, so the shell knows its own reply.
    assert!(
        notes.iter().any(|n| matches!(
            n,
            SyncOp::Done { call: Call::Batch { undid: Some(x), .. }, .. } if *x == u.undo
        )),
        "{notes:?}"
    );
    notes
}

/// Field `key` of task `id`, null when missing.
fn field(w: &World, id: &str, key: &str) -> Value {
    w.fields(id).get(key).cloned().unwrap_or(Value::Null)
}

#[test]
fn undo_of_a_done_reopens_and_puts_a_repeating_one_back_without_its_copy() {
    let line = json!({ "c1": { "t": "00000000100aadev1",
                               "fields": { "text": "milk", "done": "2026-12-15T09:00:00.000Z", "order": "a0" } } });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "r",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null },
                         "deadline": { "date": "2026-12-18", "time": null },
                         "snoozedUntil": "2026-12-16T08:00:00.000Z",
                         "repeat": { "freq": "daily", "interval": 1 },
                         "checklist": line }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Complete {
        now: NOON,
        ids: vec!["a".into(), "r".into()],
    });
    let copy = wrote(&notes)[2].clone();
    let u = undoable(&notes);
    assert_eq!(
        u.toast,
        Toast::Done {
            count: 2,
            moved_on: false,
            next: None
        }
    );
    assert!(
        field(&w, &copy, "completedAt").is_string(),
        "the completed copy"
    );
    done_well(&undo(&mut w, &u));
    assert!(field(&w, "a", "completedAt").is_null());
    // As `undoComplete`: the dates, the snooze and the ticks back, the copy gone.
    assert_eq!(field(&w, "r", "start")["date"], json!("2026-12-16"));
    assert_eq!(field(&w, "r", "deadline")["date"], json!("2026-12-18"));
    assert_eq!(
        field(&w, "r", "snoozedUntil"),
        json!("2026-12-16T08:00:00.000Z")
    );
    assert_eq!(
        field(&w, "r", "checklist")["c1"]["fields"]["done"],
        json!("2026-12-15T09:00:00.000Z")
    );
    assert!(
        w.records.get(&copy).is_none_or(|r| r.payload.is_none()),
        "the copy is gone"
    );
    // Once: a second Undo does nothing.
    let again = undo(&mut w, &u);
    assert!(wrote(&again).is_empty());
    assert!(undoable_none(&again));
}

fn undoable_none(notes: &[SyncOp]) -> bool {
    notes.iter().all(|n| {
        !matches!(
            n,
            SyncOp::Done {
                call: Call::Batch { undo: Some(_), .. },
                ..
            }
        )
    })
}

#[test]
fn a_repeating_ones_done_alone_says_its_next_start() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "r",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null },
                         "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(BatchEvent::Complete {
        now: NOON,
        ids: vec!["r".into()],
    }));
    let Toast::Done {
        count: 1,
        moved_on: true,
        next: Some(next),
    } = u.toast
    else {
        panic!("{:?}", u.toast);
    };
    assert_eq!((next.date.as_str(), next.days), ("2026-12-17", 1));
}

#[test]
fn undo_of_a_delete_puts_back_each_with_its_subtasks() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(BatchEvent::Trash {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
    }));
    assert_eq!(u.toast, Toast::Trashed { count: 2 });
    done_well(&undo(&mut w, &u));
    for id in ["a", "a1", "b"] {
        assert!(field(&w, id, "deletedAt").is_null(), "{id}");
    }
}

/// Three tasks, the first with a subtask, put in the trash, and the Undo of it.
fn three_trashed() -> (World, Undoable) {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("a1", "l1", &json!({ "parent": "a" })),
            item("b", "l1", &json!({})),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(BatchEvent::Trash {
        now: NOON,
        ids: vec!["a".into(), "b".into(), "c".into()],
    }));
    (w, u)
}

// @feature:tasks.delete
#[test]
fn undo_of_a_delete_puts_back_those_that_are_left() {
    let all = ["a", "a1", "b", "c"];
    // Deleted for good on another device since.
    for gone in all {
        let (mut w, u) = three_trashed();
        w.records.remove(gone);
        let notes = undo(&mut w, &u);
        done_well(&notes);
        let left: Vec<&str> = all.into_iter().filter(|id| *id != gone).collect();
        assert_eq!(wrote(&notes), left);
        for id in left {
            assert!(field(&w, id, "deletedAt").is_null(), "{id} without {gone}");
        }
        assert!(!w.records.contains_key(gone));
        // Once only.
        nothing_to_do(&undo(&mut w, &u));
    }
}

// @feature:tasks.delete
#[test]
fn undo_of_a_delete_says_so_when_none_is_left() {
    let (mut w, u) = three_trashed();
    for id in ["a", "a1", "b", "c"] {
        w.records.remove(id);
    }
    // And again at a second tap.
    for _ in 0..2 {
        let (_, error) = ended(&undo(&mut w, &u));
        assert_eq!(error.as_deref(), Some("No item a"));
    }
}

// @feature:tasks.delete
#[test]
fn undo_of_a_delete_puts_back_none_when_one_cant_be_written() {
    let (mut w, u) = three_trashed();
    w.records.remove("a");
    // b is there but can't be read, which isn't gone for good.
    let kept = w.records["b"].clone();
    w.records.get_mut("b").unwrap().payload = None;
    assert!(ended(&undo(&mut w, &u)).1.is_some());
    for id in ["a1", "c"] {
        assert!(field(&w, id, "deletedAt").is_string(), "{id}");
    }
    // Once it can be read again, a second tap does all of it.
    w.records.insert("b".into(), kept);
    done_well(&undo(&mut w, &u));
    for id in ["a1", "b", "c"] {
        assert!(field(&w, id, "deletedAt").is_null(), "{id}");
    }
}

// @feature:tasks.complete
#[test]
fn undo_of_done_puts_back_the_repeating_ones_that_are_left() {
    let day = json!({ "date": "2026-12-16", "time": null });
    let repeating = json!({ "start": day, "repeat": { "freq": "daily", "interval": 1 } });
    let ids = ["a", "b", "c"];
    for gone in ids {
        let mut tasks = vec![list("l1")];
        tasks.extend(ids.map(|id| item(id, "l1", &repeating)));
        let mut w = world(&tasks, &json!("unset"));
        let u = undoable(&w.batch(BatchEvent::Complete {
            now: NOON,
            ids: ids.map(str::to_owned).to_vec(),
        }));
        w.records.remove(gone);
        done_well(&undo(&mut w, &u));
        for id in ids.into_iter().filter(|id| *id != gone) {
            assert_eq!(field(&w, id, "start"), day, "{id} without {gone}");
        }
    }
}

// @feature:tasks.batch-actions
#[test]
fn undo_of_dates_puts_back_those_that_are_left() {
    let day = json!({ "date": "2026-12-10", "time": null });
    let ids = ["a", "b", "c"];
    let events = [
        BatchEvent::Date {
            now: NOON,
            ids: ids.map(str::to_owned).to_vec(),
            start: Some(json!({ "date": "2027-01-05", "time": null })),
        },
        BatchEvent::Reschedule {
            now: NOON,
            to: RescheduleTo::Tomorrow,
        },
    ];
    for event in events {
        for gone in ids {
            let mut tasks = vec![list("l1")];
            tasks.extend(ids.map(|id| item(id, "l1", &json!({ "start": day }))));
            let mut w = world(&tasks, &json!("unset"));
            let u = undoable(&w.batch(event.clone()));
            w.records.remove(gone);
            done_well(&undo(&mut w, &u));
            for id in ids.into_iter().filter(|id| *id != gone) {
                assert_eq!(field(&w, id, "start"), day, "{id} without {gone}");
            }
        }
    }
}

// @feature:tasks.duplicate
#[test]
fn duplicate_copies_each_with_its_subtasks_right_below_it_and_undo_purges_the_copies() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "order": "a0", "priority": 2, "tags": ["work"],
                         "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            item("a1", "l1", &json!({ "parent": "a", "order": "a0" })),
            item("b", "l1", &json!({ "order": "a2" })),
        ],
        &json!("unset"),
    );
    let before: Vec<String> = w.records.keys().cloned().collect();
    let u = undoable(&w.batch(BatchEvent::Duplicate {
        now: NOON,
        ids: vec!["a".into()],
    }));
    assert_eq!(
        u.toast,
        Toast::Duplicated {
            count: 1,
            files_left: false
        }
    );
    // The copies, without their history.
    let task = |r: &LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "item");
    let made: Vec<String> = w
        .records
        .iter()
        .filter(|(k, r)| !before.contains(k) && task(r))
        .map(|(k, _)| k.clone())
        .collect();
    assert_eq!(made.len(), 2, "{made:?}");
    let top = made
        .iter()
        .find(|id| w.fields(id).get("parent").is_none_or(Value::is_null))
        .unwrap()
        .clone();
    let sub = made.iter().find(|id| **id != top).unwrap().clone();
    let copy = w.fields(&top);
    assert_eq!(copy["title"], json!("a"));
    assert_eq!(copy["priority"], json!(2));
    assert_eq!(copy["tags"], json!(["work"]));
    // Not pinned: the copy is a new task of its own.
    assert!(copy.get("pinnedAt").is_none_or(Value::is_null));
    // Right below the original, before the next one.
    let order = copy["order"].as_str().unwrap();
    assert!(order > "a0" && order < "a2", "{order}");
    assert_eq!(w.fields(&sub)["parent"], json!(top));
    assert_eq!(w.fields(&sub)["title"], json!("a1"));
    done_well(&undo(&mut w, &u));
    // Purged, not trashed: nothing of the copies is left.
    for id in &made {
        assert!(
            w.records.get(id).is_none_or(|r| r.payload.is_none()),
            "{id}"
        );
    }
    assert_eq!(w.fields("a")["title"], json!("a"));
}

#[test]
fn undo_of_a_duplicate_keeps_what_was_written_in_it_since() {
    let mut w = world(
        &[list("l1"), item("a", "l1", &json!({ "order": "a0" }))],
        &json!("unset"),
    );
    let u = undoable(&w.batch(BatchEvent::Duplicate {
        now: NOON,
        ids: vec!["a".into()],
    }));
    let copy = w
        .records
        .keys()
        .find(|k| {
            !["l1", "a"].contains(&k.as_str()) && w.fields(k).get("title") == Some(&json!("a"))
        })
        .unwrap()
        .clone();
    done_well(&w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec![copy.clone()],
        priority: 2,
    }));
    done_well(&undo(&mut w, &u));
    assert!(field(&w, &copy, "deletedAt").is_string(), "in the trash");
    assert!(field(&w, "a", "deletedAt").is_null());
}

#[test]
fn undo_of_a_date_puts_back_the_start_and_the_snooze() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:30" },
                         "snoozedUntil": "2026-12-17T08:00:00.000Z" }),
            ),
            item("b", "l1", &json!({})),
        ],
        &json!(15),
    );
    let u = undoable(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        start: Some(json!({ "date": "2026-12-20", "time": "18:00" })),
    }));
    assert_eq!(u.toast, Toast::Dated { count: 2 });
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-10", "time": "09:30" })
    );
    assert_eq!(
        field(&w, "a", "snoozedUntil"),
        json!("2026-12-17T08:00:00.000Z")
    );
    assert!(field(&w, "b", "start").is_null());
    // The automatic reminder the time brought goes too.
    assert!(field(&w, "b", "reminders").is_null() || field(&w, "b", "reminders") == json!([]));
}

#[test]
fn undo_of_a_move_within_the_list_puts_back_the_sections() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            section("s2", "l1"),
            item("a", "l1", &json!({ "section": "s2" })),
            item("a1", "l1", &json!({ "parent": "a", "section": "s2" })),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(move_to("l1", Some("s1"), &["a", "c"])));
    assert_eq!(
        u.toast,
        Toast::Moved {
            count: 2,
            list: "l1".into(),
            inbox: false,
            to: "l1".into(),
            task: Some("a".into()),
            within: Some(MovedWithin {
                name: Some("s1".into()),
                apart: false,
            }),
            notebook: false,
        }
    );
    assert_eq!(field(&w, "a1", "section"), json!("s1"));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "section"), json!("s2"));
    assert_eq!(field(&w, "a1", "section"), json!("s2"));
    assert!(field(&w, "c", "section").is_null());
}

// The toast of a subtask moved to another section than its parent's offers Make it a task (the
// web's `movedApart`); one moved back beside it, and a task of its own, don't.
#[test]
fn a_subtask_moved_to_another_section_than_its_parent_is_apart() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            item("p", "l1", &json!({})),
            item("a", "l1", &json!({ "parent": "p" })),
            item("b", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let mut within =
        |section: Option<&str>, id: &str| match undoable(&w.batch(move_to("l1", section, &[id])))
            .toast
        {
            Toast::Moved {
                within: Some(within),
                ..
            } => within,
            other => panic!("{other:?}"),
        };
    let to = |section: Option<&str>, apart| MovedWithin {
        name: section.map(str::to_owned),
        apart,
    };
    assert_eq!(within(Some("s1"), "a"), to(Some("s1"), true));
    assert_eq!(within(None, "a"), to(None, false));
    assert_eq!(within(Some("s1"), "b"), to(Some("s1"), false));
}

#[test]
fn undo_of_a_move_to_another_list_moves_the_tree_back_as_it_was() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l1"),
            section("s2", "l2"),
            item("p", "l1", &json!({})),
            item("a", "l1", &json!({ "parent": "p", "section": "s1" })),
            item("a1", "l1", &json!({ "parent": "a", "section": "s1" })),
        ],
        &json!("unset"),
    );
    let mut e = move_to("l2", Some("s2"), &["a"]);
    if let BatchEvent::Move { notebook, .. } = &mut e {
        *notebook = true;
    }
    let u = undoable(&w.batch(e));
    // Its Show opens the other list at the copy.
    let Toast::Moved {
        count: 1,
        list,
        inbox: false,
        to,
        task: Some(copy),
        within: None,
        notebook: true,
    } = &u.toast
    else {
        panic!("{:?}", u.toast)
    };
    assert_eq!((list.as_str(), to.as_str()), ("l2", "l2"));
    assert_eq!(field(&w, copy, "title"), json!("a"));
    assert_eq!(in_list(&w, "l2").len(), 2);
    done_well(&undo(&mut w, &u));
    assert!(in_list(&w, "l2").is_empty());
    let back = in_list(&w, "l1");
    assert_eq!(back.len(), 3);
    let by = |title: &str| {
        back.iter()
            .find(|f| f["title"] == json!(title))
            .cloned()
            .unwrap_or_else(|| panic!("no {title}"))
    };
    let (a, a1) = (by("a"), by("a1"));
    // Under its parent again, in its section, a task again; its subtask under it.
    assert_eq!(a["parent"], json!("p"));
    assert_eq!(a["section"], json!("s1"));
    assert_eq!(a["kind"], json!("task"));
    assert_eq!(a1["section"], json!("s1"));
    assert_eq!(a1["kind"], json!("task"));
    let a_id = w
        .records
        .values()
        .find(|r| r.space_id == "l1" && w.fields(&r.id)["title"] == json!("a"))
        .map(|r| r.id.clone())
        .unwrap();
    assert_eq!(a1["parent"], json!(a_id));
}

#[test]
fn only_the_last_twenty_undos_are_kept() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({}))], &json!("unset"));
    let first = undoable(&w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: Some(json!({ "date": "2026-12-01", "time": null })),
    }));
    let mut last = first.clone();
    for day in 2..=21 {
        last = undoable(&w.batch(BatchEvent::Date {
            now: NOON,
            ids: vec!["a".into()],
            start: Some(json!({ "date": format!("2026-12-{day:02}"), "time": null })),
        }));
    }
    assert!(wrote(&undo(&mut w, &first)).is_empty());
    assert_eq!(field(&w, "a", "start")["date"], json!("2026-12-21"));
    done_well(&undo(&mut w, &last));
    assert_eq!(field(&w, "a", "start")["date"], json!("2026-12-20"));
}

#[test]
fn the_undo_event_and_its_toast_as_json() {
    let e: Event =
        serde_json::from_value(json!({ "feature": "batch", "event": "undo", "now": 1, "undo": 3 }))
            .unwrap();
    assert_eq!(e, Event::Batch(BatchEvent::Undo { now: 1, undo: 3 }));
    let u = Undoable {
        undo: 3,
        toast: Toast::Moved {
            count: 1,
            list: "Work".into(),
            inbox: false,
            to: "l1".into(),
            task: Some("a".into()),
            within: Some(MovedWithin {
                name: None,
                apart: true,
            }),
            notebook: false,
        },
    };
    assert_eq!(
        serde_json::to_value(&u).unwrap(),
        json!({ "undo": 3, "toast": {
            "kind": "moved", "count": 1, "list": "Work", "inbox": false, "to": "l1", "task": "a",
            "within": { "name": null, "apart": true },
        } })
    );
}

#[test]
fn undo_of_a_move_out_of_a_shared_list_works_when_its_members_cant_be_fetched() {
    let mut w = world(
        &[list("l1"), list("l2"), item("a", "l2", &json!({}))],
        &json!("unset"),
    );
    // l2 is shared; the server doesn't answer (503).
    l2_has(&mut w, 2);
    let u = undoable(&w.batch(move_to("l1", None, &["a"])));
    done_well(&undo(&mut w, &u));
    assert_eq!(w.asked, 1, "it asked, and went on without them");
    assert_eq!(in_list(&w, "l2").len(), 1);
    assert!(in_list(&w, "l1").is_empty());
}

#[test]
fn undo_of_a_pin_and_of_a_priority_puts_back_each_ones() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "priority": 1 })),
            item(
                "b",
                "l1",
                &json!({ "pinnedAt": "2026-01-01T00:00:00.000Z", "priority": 3 }),
            ),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(pin(&["a", "b"])));
    assert_eq!(
        u.toast,
        Toast::Pinned {
            count: 2,
            unpinned: false
        }
    );
    undo(&mut w, &u);
    assert_eq!(field(&w, "a", "pinnedAt"), Value::Null);
    assert_eq!(
        field(&w, "b", "pinnedAt"),
        json!("2026-01-01T00:00:00.000Z")
    );

    let u = undoable(&w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        priority: 2,
    }));
    assert_eq!(u.toast, Toast::Prioritized { count: 2 });
    assert_eq!(field(&w, "a", "priority"), json!(2));
    undo(&mut w, &u);
    assert_eq!(
        (field(&w, "a", "priority"), field(&w, "b", "priority")),
        (json!(1), json!(3))
    );
}

#[test]
fn unpinning_them_all_says_so() {
    let at = json!({ "pinnedAt": "2026-01-01T00:00:00.000Z" });
    let mut w = world(&[list("l1"), item("a", "l1", &at)], &json!("unset"));
    let u = undoable(&w.batch(pin(&["a"])));
    assert_eq!(
        u.toast,
        Toast::Pinned {
            count: 1,
            unpinned: true
        }
    );
    undo(&mut w, &u);
    assert_eq!(field(&w, "a", "pinnedAt"), at["pinnedAt"]);
}

#[test]
fn undo_of_a_turn_into_puts_back_each_ones_kind() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("n", "l1", &json!({ "kind": "note" })),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(turn(ItemKind::Note, &["a", "n"], &[])));
    assert_eq!(
        u.toast,
        Toast::Kinded {
            count: 1,
            into: ItemKind::Note
        }
    );
    assert_eq!(kind_of(&w, "a"), json!("note"));
    done_well(&undo(&mut w, &u));
    assert_eq!(kind_of(&w, "a"), json!("task"));
    assert_eq!(kind_of(&w, "n"), json!("note"));
    assert_eq!(
        serde_json::to_value(&u.toast).unwrap(),
        json!({ "kind": "kinded", "count": 1, "into": "note" })
    );
}

#[test]
fn undo_of_the_when_pickers_day_puts_back_each_ones_dates() {
    let a = json!({ "start": { "date": "2026-12-10", "time": "09:30" }, "reminders": [0] });
    let mut w = world(
        &[list("l1"), item("a", "l1", &a), item("b", "l1", &json!({}))],
        &json!(15),
    );
    let u = undoable(&w.batch(when(
        &["a", "b"],
        &json!({ "edit": "start", "date": "2026-12-24" }),
    )));
    assert_eq!(u.toast, Toast::Dated { count: 2 });
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "start"), a["start"]);
    assert_eq!(field(&w, "a", "reminders"), a["reminders"]);
    assert_eq!(field(&w, "b", "start"), Value::Null);
    assert_eq!(field(&w, "b", "reminders"), Value::Null);
}

// @feature:tasks.wont-do
#[test]
fn undo_of_a_wont_do_puts_each_back_as_it_was() {
    let repeating = json!({ "start": { "date": "2026-12-16", "time": null },
                            "repeat": { "freq": "daily", "interval": 1 } });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "d",
                "l1",
                &json!({ "completedAt": "2026-12-01T10:00:00.000Z" }),
            ),
            item("s", "l1", &repeating),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["a".into(), "d".into(), "s".into()],
        series: true,
    });
    let u = undoable(&notes);
    assert_eq!(
        u.toast,
        Toast::WontDo {
            count: 3,
            moved_on: false,
            next: None
        }
    );
    done_well(&undo(&mut w, &u));
    // Open again, not won't do.
    assert!(field(&w, "a", "completedAt").is_null());
    assert_ne!(field(&w, "a", "cancelled"), json!(true));
    // Done still, not won't do.
    assert_eq!(
        field(&w, "d", "completedAt"),
        json!("2026-12-01T10:00:00.000Z")
    );
    assert_ne!(field(&w, "d", "cancelled"), json!(true));
    // The series open again.
    assert!(field(&w, "s", "completedAt").is_null());
    assert_ne!(field(&w, "s", "cancelled"), json!(true));
}

// @feature:tasks.repeat-wont-do
#[test]
fn undo_of_a_wont_do_on_this_occurrence_puts_it_back_without_its_copy() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "r",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null },
                         "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::WontDo {
        now: NOON,
        ids: vec!["r".into()],
        series: false,
    });
    let copy = wrote(&notes)[1].clone();
    let u = undoable(&notes);
    assert!(matches!(
        u.toast,
        Toast::WontDo {
            count: 1,
            moved_on: true,
            next: Some(_)
        }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "r", "start")["date"], json!("2026-12-16"));
    assert!(
        w.records.get(&copy).is_none_or(|r| r.payload.is_none()),
        "the copy is gone"
    );
}

#[test]
fn tag_adds_it_to_those_without_and_removes_it_from_all() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "tags": ["Work"] })),
            item("b", "l1", &json!({ "tags": [] })),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Tag {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        tag: "work".into(),
        add: true,
    });
    done_well(&notes);
    // "a" has it already, in another spelling: only "b" is written.
    assert_eq!(wrote(&notes), vec!["b".to_owned()]);
    assert_eq!(w.fields("a")["tags"], json!(["Work"]));
    assert_eq!(w.fields("b")["tags"], json!(["work"]));
    done_well(&w.batch(BatchEvent::Tag {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        tag: "WORK".into(),
        add: false,
    }));
    assert_eq!(w.fields("a")["tags"], json!([]));
    assert_eq!(w.fields("b")["tags"], json!([]));
    assert!(w.fields("c").get("tags").is_none_or(Value::is_null));
}

/// The settings record's id (`world` makes one unless the reminder is "unset").
fn settings_id(w: &World) -> String {
    w.records
        .values()
        .find(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "settings"))
        .map(|r| r.id.clone())
        .unwrap()
}

// @feature:tags.settings @feature:tags.nested
#[test]
fn rename_tag_renames_it_and_those_inside_it_everywhere_with_its_colours_and_undo() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "tags": ["Work", "home"] })),
            item("b", "l1", &json!({ "tags": ["work/Meeting"] })),
            // Completed long ago: renamed too.
            item(
                "c",
                "l1",
                &json!({ "tags": ["work"], "completedAt": "2020-01-01T00:00:00.000Z" }),
            ),
            item("d", "l1", &json!({ "tags": ["workshop"] })),
            item("e", "l1", &json!({ "tags": ["job"] })),
        ],
        &json!(null),
    );
    let sid = settings_id(&w);
    let settings = w.records.get_mut(&sid).unwrap().payload.as_mut().unwrap();
    settings["fields"]["tagColors"] =
        json!({ "work": "red", "work/meeting": "blue", "home": "green" });
    let notes = w.batch(BatchEvent::RenameTag {
        now: NOON,
        from: "work".into(),
        to: " #Job ".into(),
    });
    done_well(&notes);
    let u = undoable(&notes);
    assert_eq!(
        u.toast,
        Toast::TagRenamed {
            count: 3,
            name: "Job".into()
        }
    );
    assert_eq!(w.fields("a")["tags"], json!(["Job", "home"]));
    assert_eq!(w.fields("b")["tags"], json!(["Job/Meeting"]));
    assert_eq!(w.fields("c")["tags"], json!(["Job"]));
    assert_eq!(w.fields("d")["tags"], json!(["workshop"]));
    assert_eq!(w.fields("e")["tags"], json!(["job"]));
    assert!(wrote(&notes).contains(&sid));
    let colors = w.fields(&sid)["tagColors"].clone();
    assert_eq!(colors["home"], json!("green"));
    assert!(colors.get("work").is_none(), "{colors}");
    done_well(&undo(&mut w, &u));
    assert_eq!(w.fields("a")["tags"], json!(["Work", "home"]));
    assert_eq!(w.fields("b")["tags"], json!(["work/Meeting"]));
    assert_eq!(w.fields("c")["tags"], json!(["work"]));
    assert_eq!(
        w.fields(&sid)["tagColors"],
        json!({ "work": "red", "work/meeting": "blue", "home": "green" })
    );
    // To itself or to nothing: nothing.
    for to in ["work", " # "] {
        let notes = w.batch(BatchEvent::RenameTag {
            now: NOON,
            from: "work".into(),
            to: to.into(),
        });
        assert!(wrote(&notes).is_empty());
    }
}

// @feature:tags.settings
#[test]
fn color_tag_picks_a_tags_colour_by_its_key_and_none_goes_back_to_automatic() {
    let mut w = world(
        &[list("l1"), item("a", "l1", &json!({ "tags": ["Work"] }))],
        &json!(null),
    );
    let sid = settings_id(&w);
    let settings = w.records.get_mut(&sid).unwrap().payload.as_mut().unwrap();
    settings["fields"]["tagColors"] = json!({ "home": "green" });
    let color = |tag: &str, color: Option<&str>| BatchEvent::ColorTag {
        now: NOON,
        tag: tag.into(),
        color: color.map(Into::into),
    };
    let notes = w.batch(color("Work", Some("red")));
    done_well(&notes);
    assert!(wrote(&notes).contains(&sid));
    assert_eq!(
        w.fields(&sid)["tagColors"],
        json!({ "home": "green", "work": "red" })
    );
    // The same again writes nothing.
    assert!(wrote(&w.batch(color("work", Some("red")))).is_empty());
    let notes = w.batch(color("WORK", None));
    assert!(wrote(&notes).contains(&sid));
    assert_eq!(w.fields(&sid)["tagColors"], json!({ "home": "green" }));
}

// @feature:tags.settings
#[test]
fn remove_tag_takes_it_off_every_task_in_any_spelling_with_undo() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "tags": ["Work", "home"] })),
            item("b", "l1", &json!({ "tags": ["work/meeting"] })),
            item(
                "c",
                "l1",
                &json!({ "tags": ["WORK"], "completedAt": "2020-01-01T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::RemoveTag {
        now: NOON,
        tag: "work".into(),
    });
    done_well(&notes);
    let u = undoable(&notes);
    assert_eq!(u.toast, Toast::TagRemoved { count: 2 });
    assert_eq!(w.fields("a")["tags"], json!(["home"]));
    // A tag inside it is a tag of its own.
    assert_eq!(w.fields("b")["tags"], json!(["work/meeting"]));
    assert_eq!(w.fields("c")["tags"], json!([]));
    done_well(&undo(&mut w, &u));
    assert_eq!(w.fields("a")["tags"], json!(["Work", "home"]));
    assert_eq!(w.fields("c")["tags"], json!(["WORK"]));
}

#[test]
fn an_empty_tag_is_written_nowhere_and_a_typed_one_is_cleaned() {
    let mut w = world(
        &[list("l1"), item("a", "l1", &json!({ "tags": [] }))],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Tag {
        now: NOON,
        ids: vec!["a".into()],
        tag: "  # ".into(),
        add: true,
    });
    assert!(wrote(&notes).is_empty());
    done_well(&w.batch(BatchEvent::Tag {
        now: NOON,
        ids: vec!["a".into()],
        tag: "#new  tag ".into(),
        add: true,
    }));
    assert_eq!(w.fields("a")["tags"], json!(["new-tag"]));
}

#[test]
fn assign_sets_the_assignee_and_who_assigned_and_unassign_clears_it() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item("b", "l1", &json!({ "assignee": "bob" })),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Assign {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        assignee: Some("bob".into()),
    });
    done_well(&notes);
    // "b" is Bob's already.
    assert_eq!(wrote(&notes), vec!["a".to_owned()]);
    assert_eq!(w.fields("a")["assignee"], json!("bob"));
    assert!(w.fields("a")["assignedBy"].is_string());
    done_well(&w.batch(BatchEvent::Assign {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        assignee: None,
    }));
    assert_eq!(w.fields("a")["assignee"], Value::Null);
    assert_eq!(w.fields("b")["assignee"], Value::Null);
}

/// A Drop on list `l1`'s page, shown first.
fn drop_in(w: &mut World, id: &str, part: &str, place: Place) -> Vec<SyncOp> {
    drop_with(w, id, &[], part, place)
}

/// The same with others selected.
fn drop_with(w: &mut World, id: &str, with: &[&str], part: &str, place: Place) -> Vec<SyncOp> {
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ensydo_core::screens::list::ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key }));
    w.settle();
    w.batch(BatchEvent::Drop {
        now: NOON,
        id: id.into(),
        list_id: "l1".into(),
        part: part.into(),
        place,
        with: with.iter().map(|t| (*t).to_owned()).collect(),
    })
}

/// A Drop on list `l1`'s page shown sorted by `sort` (grouped by section).
fn drop_sorted(w: &mut World, id: &str, sort: &str, place: Place) -> Vec<SyncOp> {
    let view = json!({ "group": "section", "sort": sort, "dir": "asc" });
    let look = ensydo_core::screens::list::ListLook {
        view: Some(serde_json::from_value(view).unwrap()),
        ..Default::default()
    };
    let key = ScreenKey::List {
        id: "l1".into(),
        look,
    };
    w.event(Event::Screens(ScreensEvent::Show { key }));
    w.settle();
    w.batch(BatchEvent::Drop {
        now: NOON,
        id: id.into(),
        list_id: "l1".into(),
        part: "none".into(),
        place,
        with: vec![],
    })
}

// @feature:tasks.move
#[test]
fn drop_sorted_by_date_takes_the_date_above_it_never_a_past_one() {
    let start = |d: &str| json!({ "start": { "date": d, "time": "09:30" } });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &start("2026-12-10")),
            item("b", "l1", &start("2026-12-20")),
            item(
                "c",
                "l1",
                &json!({ "deadline": { "date": "2026-12-24", "time": null } }),
            ),
            item("d", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    // Today is 2026-12-16. Shown a (today, it's passed), b, c, d. d let go below a: today, at no time.
    let u = undoable(&drop_sorted(&mut w, "d", "due", Place::Before("b".into())));
    assert_eq!(
        field(&w, "d", "start"),
        json!({ "date": "2026-12-16", "time": null })
    );
    assert!(matches!(u.toast, Toast::DroppedDay { day: Some(_) }));
    done_well(&undo(&mut w, &u));
    assert!(field(&w, "d", "start").is_null());
    // One with only a deadline: that's its date. Let go on top (none above it): a's, today.
    undoable(&drop_sorted(&mut w, "c", "due", Place::Start));
    assert_eq!(
        field(&w, "c", "deadline"),
        json!({ "date": "2026-12-16", "time": null })
    );
    // Its time stays; below d (no date), the date goes.
    let u = undoable(&drop_sorted(&mut w, "b", "due", Place::End));
    assert_eq!(u.toast, Toast::DroppedDay { day: None });
    assert!(field(&w, "b", "start").is_null());
}

// @feature:tasks.move
// @feature:tasks.drag-reorder
#[test]
fn drop_on_today_puts_it_on_today_keeping_its_time_with_undo() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-20", "time": "09:30" } }),
            ),
            item(
                "b",
                "l1",
                &json!({ "deadline": { "date": "2026-12-24", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let on = |id: &str, day: DropDay| BatchEvent::DropDay {
        now: NOON,
        id: id.into(),
        day,
    };
    // Today is 2026-12-16: a goes there at its own time, the toast names the day.
    let u = undoable(&w.batch(on("a", DropDay::Today)));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-16", "time": "09:30" })
    );
    assert!(matches!(u.toast, Toast::DroppedDay { day: Some(_) }));
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-20", "time": "09:30" })
    );
    // One with only a deadline: that's its date.
    undoable(&w.batch(on("b", DropDay::Today)));
    assert_eq!(
        field(&w, "b", "deadline"),
        json!({ "date": "2026-12-16", "time": null })
    );
    // On that day already: nothing to undo. Tomorrow is the 17th.
    assert!(undoable_none(&w.batch(on("b", DropDay::Today))));
    undoable(&w.batch(on("b", DropDay::Tomorrow)));
    assert_eq!(
        field(&w, "b", "deadline"),
        json!({ "date": "2026-12-17", "time": null })
    );
}

// A subtask with its own day is a row of its own in Upcoming (6na68HLl on the web).
// @feature:tasks.drag-reorder
#[test]
fn a_subtask_dropped_on_an_upcoming_day_only_changes_its_day() {
    let start = json!({ "date": "2026-12-17", "time": null });
    let mut w = world(
        &[
            list("l1"),
            item("p", "l1", &json!({ "start": start, "section": "s1" })),
            item(
                "sub",
                "l1",
                &json!({ "start": start, "section": "s1", "parent": "p" }),
            ),
        ],
        &json!("unset"),
    );
    undoable(&w.batch(BatchEvent::DropDay {
        now: NOON,
        id: "sub".into(),
        day: DropDay::On("2026-12-19".into()),
    }));
    let on = json!({ "date": "2026-12-19", "time": null });
    assert_eq!(field(&w, "sub", "start"), on);
    assert_eq!(field(&w, "sub", "section"), json!("s1"));
    assert_eq!(field(&w, "sub", "parent"), json!("p"));
    assert_eq!(field(&w, "p", "start"), start);
}

// @feature:tasks.drag-reorder
#[test]
fn drop_on_an_upcoming_group_puts_it_on_that_day_later_or_no_date() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-17", "time": "09:30" } }),
            ),
            item(
                "far",
                "l1",
                &json!({ "start": { "date": "2027-01-20", "time": null } }),
            ),
            item(
                "n",
                "l1",
                &json!({ "kind": "note", "start": { "date": "2026-12-17", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let on = |id: &str, day: DropDay| BatchEvent::DropDay {
        now: NOON,
        id: id.into(),
        day,
    };
    // The shell sends a day as `{"on": date}`.
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "dropDay", "now": NOON, "id": "a", "day": { "on": "2026-12-19" }
    }))
    .expect("dropDay on a date");
    let u = undoable(&w.batch(sent));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-19", "time": "09:30" })
    );
    assert!(matches!(u.toast, Toast::DroppedDay { day: Some(_) }));
    // Later: a week from today (the 16th); one later than the week already stays.
    undoable(&w.batch(on("a", DropDay::Later)));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-23", "time": "09:30" })
    );
    assert!(undoable_none(&w.batch(on("far", DropDay::Later))));
    // No date: its dates go, the toast says so; Undo brings them back.
    let u = undoable(&w.batch(on("a", DropDay::None)));
    assert_eq!(field(&w, "a", "start"), json!(null));
    assert_eq!(u.toast, Toast::DroppedDay { day: None });
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-23", "time": "09:30" })
    );
    // A note takes no date from an Upcoming group, but does from Browse's Today.
    assert!(undoable_none(
        &w.batch(on("n", DropDay::On("2026-12-19".into())))
    ));
    undoable(&w.batch(on("n", DropDay::Today)));
    assert_eq!(
        field(&w, "n", "start"),
        json!({ "date": "2026-12-16", "time": null })
    );
}

// @feature:tasks.drag-reorder
#[test]
fn drop_on_today_evening_or_a_list_sets_the_evening_today_or_moves_it() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-18", "time": "09:30" } }),
            ),
            item(
                "e",
                "l1",
                &json!({ "evening": true, "start": { "date": "2026-12-16", "time": null } }),
            ),
            item(
                "late",
                "l1",
                &json!({ "deadline": { "date": "2026-12-10", "time": null } }),
            ),
            item(
                "e2",
                "l1",
                &json!({ "evening": true, "start": { "date": "2026-12-16", "time": null } }),
            ),
            item(
                "n",
                "l1",
                &json!({ "kind": "note", "start": { "date": "2026-12-16", "time": null } }),
            ),
            item(
                "m",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let on = |id: &str, to: TodayDrop| BatchEvent::DropToday {
        now: NOON,
        id: id.into(),
        to,
    };
    // The shell sends This Evening as "evening": a goes to this evening, on today (the 16th),
    // at its own time; Undo puts it back.
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "dropToday", "now": NOON, "id": "a", "to": "evening"
    }))
    .expect("dropToday on the evening");
    let u = undoable(&w.batch(sent));
    assert_eq!(field(&w, "a", "evening"), json!(true));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-16", "time": "09:30" })
    );
    assert!(matches!(
        u.toast,
        Toast::DroppedToday {
            evening: Some(true),
            day: Some(_)
        }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "evening"), json!(false));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-18", "time": "09:30" })
    );
    // Already this evening's, or a note: nothing.
    assert!(undoable_none(&w.batch(on("e", TodayDrop::Evening))));
    assert!(undoable_none(&w.batch(on("n", TodayDrop::Evening))));
    // Out of This Evening onto its list: no longer the evening's.
    let u = undoable(&w.batch(on("e", TodayDrop::List("l1".into()))));
    assert_eq!(field(&w, "e", "evening"), json!(false));
    assert_eq!(
        u.toast,
        Toast::DroppedToday {
            evening: Some(false),
            day: None
        }
    );
    // Out of Overdue onto its list: today's; Undo puts its deadline back.
    let u = undoable(&w.batch(on("late", TodayDrop::List("l1".into()))));
    assert_eq!(
        field(&w, "late", "deadline"),
        json!({ "date": "2026-12-16", "time": null })
    );
    assert!(matches!(
        u.toast,
        Toast::DroppedToday {
            evening: None,
            day: Some(_)
        }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "late", "deadline"),
        json!({ "date": "2026-12-10", "time": null })
    );
    // Onto another list's group it's only moved there, as the web's `toList`: an overdue one
    // stays overdue, an evening one stays this evening's.
    let late = undoable(&w.batch(on("late", TodayDrop::List("l2".into()))));
    assert!(matches!(late.toast, Toast::Moved { count: 1, .. }));
    let eve = undoable(&w.batch(on("e2", TodayDrop::List("l2".into()))));
    let moved = in_list(&w, "l2");
    let of = |title: &str| moved.iter().find(|f| f["title"] == json!(title)).unwrap();
    assert_eq!(
        of("late")["deadline"],
        json!({ "date": "2026-12-10", "time": null })
    );
    assert_eq!(of("e2")["evening"], json!(true));
    done_well(&undo(&mut w, &eve));
    done_well(&undo(&mut w, &late));
    assert!(in_list(&w, "l2").is_empty());
    // Its own list's group from its own: nothing.
    assert!(undoable_none(
        &w.batch(on("m", TodayDrop::List("l1".into())))
    ));
    // Another list's group: moved there, as a Move.
    let u = undoable(&w.batch(on("m", TodayDrop::List("l2".into()))));
    assert!(matches!(u.toast, Toast::Moved { count: 1, .. }));
    assert_eq!(in_list(&w, "l2").len(), 1);
    done_well(&undo(&mut w, &u));
    assert!(in_list(&w, "l2").is_empty());
}

/// A card let go in another column of a smart view's board (`groupChanges`): the column's
/// field, with the toast that says it and its Undo.
// @feature:views.smart-board
#[test]
fn drop_in_a_smart_boards_column_sets_the_columns_field() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-18", "time": "09:30" }, "tags": ["Work", "home"] }),
            ),
            item(
                "e",
                "l1",
                &json!({ "evening": true, "start": { "date": "2026-12-16", "time": null } }),
            ),
            item(
                "late",
                "l1",
                &json!({ "deadline": { "date": "2026-12-10", "time": null } }),
            ),
            item("n", "l1", &json!({ "kind": "note" })),
        ],
        &json!("unset"),
    );
    let g = |group: Value| -> ColumnKey {
        serde_json::from_value(json!({ "kind": "group", "group": group })).unwrap()
    };
    let drop = |id: &str, from: ColumnKey, to: ColumnKey| BatchEvent::DropColumn {
        now: NOON,
        id: id.into(),
        from,
        to,
        place: None,
        of: None,
        with: Vec::new(),
    };
    let day = |date: &str| g(json!({ "kind": "day", "date": date, "days": 1 }));
    // The shell sends the columns' keys as the board has them: onto tomorrow, keeping its time.
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "dropColumn", "now": NOON, "id": "a",
        "from": { "kind": "group", "group": { "kind": "day", "date": "2026-12-18", "days": 2 } },
        "to": { "kind": "group", "group": { "kind": "day", "date": "2026-12-17", "days": 1 } }
    }))
    .expect("dropColumn");
    let u = undoable(&w.batch(sent));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-17", "time": "09:30" })
    );
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn {
            day: Some(_),
            no_date: false,
            evening: None,
            ..
        }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-18", "time": "09:30" })
    );
    // No date: its dates go.
    let none = g(json!({ "kind": "noDate" }));
    let u = undoable(&w.batch(drop("a", day("2026-12-18"), none.clone())));
    assert_eq!(field(&w, "a", "start"), json!(null));
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn { no_date: true, .. }
    ));
    done_well(&undo(&mut w, &u));
    // A priority's column sets it.
    let u = undoable(&w.batch(drop(
        "a",
        g(json!({ "kind": "priority", "priority": 0 })),
        g(json!({ "kind": "priority", "priority": 3 })),
    )));
    assert_eq!(field(&w, "a", "priority"), json!(3));
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn { level: Some(3), .. }
    ));
    // A tag's swaps its first tag for that one (spelled as it has it); No tag takes the first off.
    let work = g(json!({ "kind": "tag", "tag": "Work" }));
    let u = undoable(&w.batch(drop(
        "a",
        work.clone(),
        g(json!({ "kind": "tag", "tag": "HOME" })),
    )));
    assert_eq!(field(&w, "a", "tags"), json!(["home"]));
    assert_eq!(
        u.toast,
        Toast::DroppedColumn {
            evening: None,
            day: None,
            no_date: false,
            level: None,
            tag: Some("home".into()),
            untag: None
        }
    );
    done_well(&undo(&mut w, &u));
    let u = undoable(&w.batch(drop("a", work.clone(), g(json!({ "kind": "noTag" })))));
    assert_eq!(field(&w, "a", "tags"), json!(["home"]));
    assert!(matches!(u.toast, Toast::DroppedColumn { untag: Some(ref t), .. } if t == "Work"));
    done_well(&undo(&mut w, &u));
    // This Evening: the evening's, on today; out of it, no longer the evening's.
    let l1 = g(json!({ "kind": "list", "id": "l1" }));
    let u = undoable(&w.batch(drop("a", l1.clone(), ColumnKey::Evening)));
    assert_eq!(field(&w, "a", "evening"), json!(true));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-16", "time": "09:30" })
    );
    done_well(&undo(&mut w, &u));
    assert!(undoable_none(&w.batch(drop(
        "n",
        l1.clone(),
        ColumnKey::Evening
    ))));
    let u = undoable(&w.batch(drop("e", ColumnKey::Evening, l1.clone())));
    assert_eq!(field(&w, "e", "evening"), json!(false));
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn {
            evening: Some(false),
            ..
        }
    ));
    // Out of Overdue onto a priority: today's too; onto a day only that day.
    let overdue = g(json!({ "kind": "overdue" }));
    undoable(&w.batch(drop(
        "late",
        overdue.clone(),
        g(json!({ "kind": "priority", "priority": 2 })),
    )));
    assert_eq!(
        field(&w, "late", "deadline"),
        json!({ "date": "2026-12-16", "time": null })
    );
    assert_eq!(field(&w, "late", "priority"), json!(2));
    // Pinned and Overdue take no drop, nor its own column; a note takes no date.
    assert!(undoable_none(&w.batch(drop("a", l1.clone(), overdue))));
    assert!(undoable_none(&w.batch(drop(
        "a",
        l1.clone(),
        g(json!({ "kind": "pinned" }))
    ))));
    assert!(undoable_none(&w.batch(drop("a", l1.clone(), l1.clone()))));
    assert!(undoable_none(&w.batch(drop(
        "n",
        none.clone(),
        day("2026-12-17")
    ))));
    // Another list's column: moved there, as a Move.
    let u = undoable(&w.batch(drop("a", l1, g(json!({ "kind": "list", "id": "l2" })))));
    assert!(matches!(u.toast, Toast::Moved { count: 1, .. }));
    assert_eq!(in_list(&w, "l2").len(), 1);
    done_well(&undo(&mut w, &u));
    assert!(in_list(&w, "l2").is_empty());
}

/// Anytime's board shown as `config` says (grouped and sorted), and its key.
fn anytime_board(w: &mut World, config: &Value) -> (SmartOf, ScreenKey) {
    let of = SmartOf::View {
        view: ViewKind::Anytime,
    };
    let look = ensydo_core::screens::list::ListLook {
        view: Some(serde_json::from_value(config.clone()).unwrap()),
        ..Default::default()
    };
    let key = ScreenKey::SmartBoard {
        of: of.clone(),
        look,
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    (of, key)
}

/// A card let go at a new place in its own column of a smart view's board (`#groupPlan`): by
/// hand, between its neighbours of its list; sorted, the neighbour's value while it stays in
/// its column; across columns by hand, the column's field and its place.
// @feature:views.smart-board
#[test]
fn drop_in_its_own_column_of_a_smart_board_takes_its_place_or_its_neighbours_value() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            ordered("x", "a0", &json!({ "priority": 2 })),
            ordered("y", "a2", &json!({})),
            ordered("z", "a4", &json!({})),
            item("o", "l2", &json!({ "order": "a1" })),
        ],
        &json!("unset"),
    );
    let l = |id: &str| -> ColumnKey {
        serde_json::from_value(json!({ "kind": "group", "group": { "kind": "list", "id": id } }))
            .unwrap()
    };
    let (of, shown) = anytime_board(
        &mut w,
        &json!({ "group": "list", "sort": "manual", "dir": "asc" }),
    );
    let drop = |id: &str, from: ColumnKey, to: ColumnKey, place: Place| BatchEvent::DropColumn {
        now: NOON,
        id: id.into(),
        from,
        to,
        place: Some(place),
        of: Some(of.clone()),
        with: Vec::new(),
    };
    // By hand: between its neighbours, no toast.
    let notes = w.batch(drop("z", l("l1"), l("l1"), Place::Before("y".into())));
    assert_eq!(wrote(&notes), vec!["z".to_owned()]);
    assert!(undoable_none(&notes));
    let z = order_of(&w, "z");
    assert!("a0" < z.as_str() && z.as_str() < "a2", "{z}");
    // Its own place again: nothing.
    w.settle();
    assert!(wrote(&w.batch(drop("x", l("l1"), l("l1"), Place::Start))).is_empty());
    // As the shell sends it.
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "dropColumn", "now": NOON, "id": "x",
        "from": { "kind": "group", "group": { "kind": "list", "id": "l1" } },
        "to": { "kind": "group", "group": { "kind": "list", "id": "l1" } },
        "place": "end", "of": { "kind": "view", "view": { "kind": "anytime" } }
    }))
    .expect("dropColumn with a place");
    done_well(&w.batch(sent));
    assert!(order_of(&w, "x").as_str() > "a2");
    // Sorted by priority: the neighbour's (above, else below), with its toast and Undo.
    w.event(Event::Screens(ScreensEvent::Hide { key: shown }));
    let (of, shown) = anytime_board(
        &mut w,
        &json!({ "group": "list", "sort": "priority", "dir": "asc" }),
    );
    let drop = |id: &str, place: Place| BatchEvent::DropColumn {
        now: NOON,
        id: id.into(),
        from: l("l1"),
        to: l("l1"),
        place: Some(place),
        of: Some(of.clone()),
        with: Vec::new(),
    };
    let u = undoable(&w.batch(drop("y", Place::Start)));
    assert_eq!(field(&w, "y", "priority"), json!(2));
    assert_eq!(u.toast, Toast::DroppedPriority { level: 2 });
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "y", "priority"), json!(0));
    // By hand into another column: its field, and its place there.
    w.event(Event::Screens(ScreensEvent::Hide { key: shown }));
    let (of, _) = anytime_board(
        &mut w,
        &json!({ "group": "priority", "sort": "manual", "dir": "asc" }),
    );
    let p = |n: u8| -> ColumnKey {
        serde_json::from_value(
            json!({ "kind": "group", "group": { "kind": "priority", "priority": n } }),
        )
        .unwrap()
    };
    let u = undoable(&w.batch(BatchEvent::DropColumn {
        now: NOON,
        id: "x".into(),
        from: p(2),
        to: p(0),
        place: Some(Place::Before("y".into())),
        of: Some(of),
        with: Vec::new(),
    }));
    assert_eq!(field(&w, "x", "priority"), json!(0));
    let (x, z) = (order_of(&w, "x"), order_of(&w, "z"));
    assert!(z < x && x.as_str() < "a2", "{z} {x}");
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn { level: Some(0), .. }
    ));
}

/// Several selected cards dragged into a column together (`#groupDroppedMany`): each open one
/// gets its field, one Undo for all; into another list's column, all of them move there.
// @feature:views.smart-board
#[test]
fn drop_of_several_in_a_smart_boards_column_sets_the_field_of_each() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item("a", "l1", &json!({ "priority": 0 })),
            item("b", "l1", &json!({ "priority": 1 })),
            item(
                "done",
                "l1",
                &json!({ "completedAt": "2026-12-15T09:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    let g = |group: Value| -> ColumnKey {
        serde_json::from_value(json!({ "kind": "group", "group": group })).unwrap()
    };
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "dropColumn", "now": NOON, "id": "a",
        "from": { "kind": "group", "group": { "kind": "priority", "priority": 0 } },
        "to": { "kind": "group", "group": { "kind": "priority", "priority": 3 } },
        "with": ["b", "done"]
    }))
    .expect("dropColumn with others");
    let u = undoable(&w.batch(sent));
    assert_eq!(field(&w, "a", "priority"), json!(3));
    assert_eq!(field(&w, "b", "priority"), json!(3));
    assert_eq!(field(&w, "done", "priority"), json!(null));
    assert!(matches!(
        u.toast,
        Toast::DroppedColumn { level: Some(3), .. }
    ));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "priority"), json!(0));
    assert_eq!(field(&w, "b", "priority"), json!(1));
    // Another list's column: all of them there.
    let u = undoable(&w.batch(BatchEvent::DropColumn {
        now: NOON,
        id: "a".into(),
        from: g(json!({ "kind": "list", "id": "l1" })),
        to: g(json!({ "kind": "list", "id": "l2" })),
        place: None,
        of: None,
        with: vec!["b".into()],
    }));
    assert!(matches!(u.toast, Toast::Moved { count: 2, .. }));
    assert_eq!(in_list(&w, "l2").len(), 2);
}

/// Sorted by date, a card beside an overdue one would take today, out of Overdue: it stays as
/// it is (`adoptChanges` keeps it in its group).
// @feature:views.smart-board
#[test]
fn drop_in_a_smart_boards_column_takes_no_value_that_moves_it_out() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "deadline": { "date": "2026-12-10", "time": null } }),
            ),
            item(
                "b",
                "l1",
                &json!({ "deadline": { "date": "2026-12-12", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let (of, _) = anytime_board(
        &mut w,
        &json!({ "group": "due", "sort": "due", "dir": "asc" }),
    );
    let overdue: ColumnKey =
        serde_json::from_value(json!({ "kind": "group", "group": { "kind": "overdue" } })).unwrap();
    let notes = w.batch(BatchEvent::DropColumn {
        now: NOON,
        id: "b".into(),
        from: overdue.clone(),
        to: overdue,
        place: Some(Place::Start),
        of: Some(of),
        with: Vec::new(),
    });
    assert!(wrote(&notes).is_empty());
    assert_eq!(
        field(&w, "b", "deadline"),
        json!({ "date": "2026-12-12", "time": null })
    );
}

#[test]
fn drop_sorted_by_priority_takes_the_neighbours_priority_and_a_note_nothing() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "priority": 3 })),
            item("b", "l1", &json!({ "priority": 1 })),
            item("n", "l1", &json!({ "kind": "note" })),
        ],
        &json!("unset"),
    );
    // Shown a, b, n. b let go on top: a's, the one below it.
    let u = undoable(&drop_sorted(&mut w, "b", "priority", Place::Start));
    assert_eq!(u.toast, Toast::DroppedPriority { level: 3 });
    assert_eq!(field(&w, "b", "priority"), json!(3));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "b", "priority"), json!(1));
    // A note, or let go where it was: nothing written.
    assert!(wrote(&drop_sorted(&mut w, "n", "priority", Place::Start)).is_empty());
    assert!(wrote(&drop_sorted(&mut w, "a", "priority", Place::Start)).is_empty());
    // Sorted by title: nothing taken.
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "title": "A", "priority": 3 })),
            item("b", "l1", &json!({ "title": "B", "priority": 1 })),
        ],
        &json!("unset"),
    );
    assert!(wrote(&drop_sorted(&mut w, "b", "title", Place::Start)).is_empty());
}

fn ordered(id: &str, order: &str, more: &Value) -> LocalRecord {
    let mut f = json!({ "order": order });
    f.as_object_mut()
        .unwrap()
        .extend(more.as_object().unwrap().clone());
    item(id, "l1", &f)
}

fn order_of(w: &World, id: &str) -> String {
    w.fields(id)["order"].as_str().unwrap().to_owned()
}

// @feature:tasks.move
#[test]
fn drop_in_manual_order_puts_it_between_its_new_neighbours() {
    let mut w = world(
        &[
            list("l1"),
            ordered("a", "a0", &json!({})),
            ordered("b", "a1", &json!({})),
            ordered("c", "a2", &json!({})),
        ],
        &json!("unset"),
    );
    let notes = drop_in(&mut w, "c", "none", Place::Start);
    done_well(&notes);
    assert_eq!(wrote(&notes), ["c"]);
    assert!(order_of(&w, "c").as_str() < "a0");
    let notes = drop_in(&mut w, "c", "none", Place::Before("b".into()));
    assert_eq!(wrote(&notes), ["c"]);
    let c = order_of(&w, "c");
    assert!("a0" < c.as_str() && c.as_str() < "a1", "{c}");
    // Let go where it was: nothing written.
    assert!(wrote(&drop_in(&mut w, "c", "none", Place::Before("b".into()))).is_empty());
    // Before itself, or before one that's gone: nothing written.
    assert!(wrote(&drop_in(&mut w, "c", "none", Place::Before("c".into()))).is_empty());
    assert!(wrote(&drop_in(&mut w, "c", "none", Place::Before("gone".into()))).is_empty());
    // At the end.
    done_well(&drop_in(&mut w, "a", "none", Place::End));
    assert!(order_of(&w, "a") > order_of(&w, "b"));
}

// @feature:tasks.move
#[test]
fn drop_into_another_section_moves_it_there_with_its_subtasks() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            ordered("a", "a0", &json!({})),
            ordered("a1", "a0", &json!({ "parent": "a" })),
            ordered("x", "a0", &json!({ "section": "s1" })),
            ordered("y", "a1", &json!({ "section": "s1" })),
        ],
        &json!("unset"),
    );
    let notes = drop_in(&mut w, "a", "sec:s1", Place::Before("y".into()));
    done_well(&notes);
    assert_eq!(w.fields("a")["section"], json!("s1"));
    assert_eq!(w.fields("a1")["section"], json!("s1"));
    // The screens read its subtask again too.
    assert_eq!(wrote(&notes), ["a", "a1"]);
    let a = order_of(&w, "a");
    assert!("a0" < a.as_str() && a.as_str() < "a1", "{a}");
    // And back out, to the end of the tasks without a section.
    let notes = drop_in(&mut w, "a", "none", Place::Start);
    done_well(&notes);
    assert!(w.fields("a")["section"].is_null());
    assert!(w.fields("a1")["section"].is_null());
}

// @feature:tasks.move
#[test]
fn drop_out_of_pinned_unpins_it_and_without_pinned_ones_there_is_no_pinned_to_drop_in() {
    let mut w = world(
        &[
            list("l1"),
            ordered("a", "a0", &json!({})),
            ordered(
                "p",
                "a1",
                &json!({ "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    let notes = drop_in(&mut w, "p", "none", Place::Start);
    done_well(&notes);
    assert!(w.fields("p")["pinnedAt"].is_null());
    assert!(order_of(&w, "p").as_str() < "a0");
    assert!(wrote(&drop_in(&mut w, "a", "pinned", Place::Start)).is_empty());
}

/// Three pinned tasks a second apart, `p`, `q` and `r`, a section and three tasks that aren't.
fn with_pinned() -> World {
    let at = |s: &str| json!({ "pinnedAt": format!("2026-12-01T00:00:{s}.000Z") });
    world(
        &[
            list("l1"),
            section("s1", "l1"),
            ordered("a", "a0", &json!({})),
            ordered("b", "a1", &json!({ "section": "s1" })),
            ordered("c", "a2", &json!({ "section": "s1" })),
            ordered("a1", "a0", &json!({ "parent": "a" })),
            ordered("p", "a3", &at("01")),
            ordered("q", "a4", &at("02")),
            ordered("r", "a5", &at("03")),
        ],
        &json!("unset"),
    )
}

// The web's `#droppedPinned`: Pinned is in the order they were pinned.
// @feature:tasks.pin
#[test]
fn drop_into_pinned_pins_it_between_its_neighbours() {
    let mut w = with_pinned();
    done_well(&drop_in(&mut w, "b", "pinned", Place::Before("q".into())));
    assert_eq!(pinned_at(&w, "b"), json!("2026-12-01T00:00:01.500Z"));
    // Its section stays: unpinned, it's back there.
    assert_eq!(field(&w, "b", "section"), json!("s1"));
    // Within it: first, a second before the one below; last, now.
    done_well(&drop_in(&mut w, "r", "pinned", Place::Start));
    assert_eq!(pinned_at(&w, "r"), json!("2026-12-01T00:00:00.000Z"));
    done_well(&drop_in(&mut w, "p", "pinned", Place::End));
    assert_eq!(pinned_at(&w, "p"), json!("2026-12-16T11:00:00.000Z"));
    // Where it is already nothing changes.
    assert!(wrote(&drop_in(&mut w, "p", "pinned", Place::End)).is_empty());
    assert!(wrote(&drop_in(&mut w, "b", "pinned", Place::Before("q".into()))).is_empty());
}

// @feature:tasks.unnest
#[test]
fn drop_of_a_subtask_into_pinned_makes_it_a_task_pinned_there_with_undo() {
    let mut w = with_pinned();
    let notes = drop_in(&mut w, "a1", "pinned", Place::Before("r".into()));
    let u = undoable(&notes);
    assert!(matches!(u.toast, Toast::Unnested { count: 1, .. }));
    assert_eq!(field(&w, "a1", "parent"), json!(null));
    assert_eq!(pinned_at(&w, "a1"), json!("2026-12-01T00:00:02.500Z"));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a1", "parent"), json!("a"));
    assert_eq!(pinned_at(&w, "a1"), json!(null));
}

// The web's `#droppedMany` and `#droppedManyPinned`.
// @feature:tasks.drag-reorder
#[test]
fn drop_of_several_selected_puts_them_there_in_the_order_they_had() {
    let mut w = with_pinned();
    // c dragged before a, with b and p selected: p was shown first (Pinned), then b.
    done_well(&drop_with(
        &mut w,
        "c",
        &["b", "p"],
        "none",
        Place::Before("a".into()),
    ));
    let orders = ["p", "b", "c", "a"].map(|t| order_of(&w, t));
    assert!(orders.is_sorted(), "{orders:?}");
    for t in ["p", "b", "c"] {
        assert_eq!(field(&w, t, "section"), json!(null), "{t}");
        assert_eq!(pinned_at(&w, t), json!(null), "{t}");
    }
    // Among themselves: after the last, the first two.
    done_well(&drop_with(&mut w, "p", &["b"], "none", Place::End));
    let orders = ["c", "a", "p", "b"].map(|t| order_of(&w, t));
    assert!(orders.is_sorted(), "{orders:?}");
    // Into Pinned, between q and r.
    done_well(&drop_with(
        &mut w,
        "a",
        &["c"],
        "pinned",
        Place::Before("r".into()),
    ));
    assert_eq!(pinned_at(&w, "c"), json!("2026-12-01T00:00:02.500Z"));
    assert_eq!(pinned_at(&w, "a"), json!("2026-12-01T00:00:02.750Z"));
    // A task that isn't selected goes alone.
    done_well(&drop_in(&mut w, "b", "sec:s1", Place::Start));
    assert_eq!(field(&w, "p", "section"), json!(null));
}

// The tasks without a section have no part on the page while there are none.
// @feature:tasks.pin
#[test]
fn drop_of_the_last_pinned_task_goes_to_no_section() {
    let mut w = world(
        &[
            list("l1"),
            ordered(
                "p",
                "a1",
                &json!({ "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    done_well(&drop_in(&mut w, "p", "none", Place::Start));
    assert_eq!(pinned_at(&w, "p"), json!(null));
}

// `#withOthers`, `#droppedManyPinned`: a subtask shown apart goes alone, and not into Pinned along with others.
// @feature:tasks.drag-reorder
#[test]
fn a_subtask_shown_apart_takes_no_others_along_nor_goes_along_into_pinned() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            ordered("a", "a0", &json!({})),
            ordered("a1", "a1", &json!({ "parent": "a", "section": "s1" })),
            ordered("x", "a2", &json!({})),
            ordered(
                "p",
                "a3",
                &json!({ "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
        ],
        &json!("unset"),
    );
    done_well(&drop_with(&mut w, "x", &["a1"], "pinned", Place::End));
    assert_ne!(pinned_at(&w, "x"), json!(null));
    assert_eq!(pinned_at(&w, "a1"), json!(null));
    done_well(&drop_with(&mut w, "a1", &["a"], "none", Place::Start));
    assert_eq!(field(&w, "a1", "section"), json!(null));
    assert_eq!(order_of(&w, "a"), "a0");
}

#[test]
fn a_drop_with_others_as_json() {
    let e: BatchEvent = serde_json::from_value(json!({
        "event": "drop", "now": NOON, "id": "a", "listId": "l1", "part": "pinned",
        "place": { "before": "b" }, "with": ["c"],
    }))
    .unwrap();
    assert!(matches!(e, BatchEvent::Drop { with, .. } if with == ["c"]));
}

// A board's column holds its pinned cards (a list's section doesn't: they're in Pinned), so a
// drop's place is among the column's cards while the list shows as a board.
// @feature:board.cards
#[test]
fn drop_on_a_board_takes_its_place_among_the_columns_cards() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            ordered("x", "a0", &json!({ "section": "s1" })),
            ordered(
                "p",
                "a1",
                &json!({ "section": "s1", "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            ordered("y", "a2", &json!({ "section": "s1" })),
            ordered("c", "a3", &json!({})),
        ],
        &json!("unset"),
    );
    let look = ensydo_core::screens::list::ListLook::default();
    for key in [
        ScreenKey::List {
            id: "l1".into(),
            look: look.clone(),
        },
        ScreenKey::Board {
            id: "l1".into(),
            look,
        },
    ] {
        w.event(Event::Screens(ScreensEvent::Show { key }));
    }
    w.settle();
    let notes = w.batch(BatchEvent::Drop {
        now: NOON,
        id: "c".into(),
        list_id: "l1".into(),
        part: "sec:s1".into(),
        place: Place::Before("p".into()),
        with: vec![],
    });
    done_well(&notes);
    assert_eq!(w.fields("c")["section"], json!("s1"));
    // Right before the pinned card, which the list's section (pinned cards apart) doesn't hold.
    let c = order_of(&w, "c");
    assert!("a0" < c.as_str() && c.as_str() < "a1", "{c}");
}

#[test]
fn drop_without_its_list_shown_writes_nothing() {
    let mut w = world(
        &[list("l1"), ordered("a", "a0", &json!({}))],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Drop {
        now: NOON,
        id: "a".into(),
        list_id: "l1".into(),
        part: "none".into(),
        place: Place::Start,
        with: vec![],
    });
    assert!(wrote(&notes).is_empty());
}

#[test]
fn drop_of_a_subtask_into_another_section_keeps_it_one_shown_there_with_undo() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l1"),
            ordered("a", "a0", &json!({})),
            ordered("a1", "a0", &json!({ "parent": "a" })),
            ordered("a2", "a0", &json!({ "parent": "a1" })),
            ordered("x", "a5", &json!({ "section": "s1" })),
            item("o", "l2", &json!({ "order": "a0" })),
        ],
        &json!("unset"),
    );
    let notes = drop_in(&mut w, "a1", "sec:s1", Place::End);
    let u = undoable(&notes);
    let Toast::Moved { task, within, .. } = &u.toast else {
        panic!("{:?}", u.toast);
    };
    assert_eq!(task.as_deref(), Some("a1"));
    assert!(within.as_ref().unwrap().apart);
    assert_eq!(field(&w, "a1", "parent"), json!("a"));
    assert_eq!(field(&w, "a1", "section"), json!("s1"));
    assert!(order_of(&w, "a1").as_str() > "a5");
    // Its own subtask goes along.
    assert_eq!(field(&w, "a2", "section"), json!("s1"));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a1", "section"), json!(null));
    assert_eq!(field(&w, "a2", "section"), json!(null));
    assert_eq!(order_of(&w, "a1"), "a0");
    // A task of another list takes no drop here.
    assert!(wrote(&drop_in(&mut w, "o", "sec:s1", Place::Start)).is_empty());
}

// @feature:tasks.unnest
#[test]
fn drop_of_a_subtask_among_the_tasks_of_its_part_makes_it_a_task_there_with_undo() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            ordered("a", "a0", &json!({ "title": "Plan [it](https://x.org)" })),
            ordered("a1", "a0", &json!({ "parent": "a" })),
            ordered(
                "a2",
                "a1",
                &json!({ "parent": "a1", "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            ordered("b", "a1", &json!({})),
            ordered("c", "a2", &json!({})),
        ],
        &json!("unset"),
    );
    // Before c: a task of its own between b and c, its parent named plain in the toast.
    let notes = drop_in(&mut w, "a1", "none", Place::Before("c".into()));
    let u = undoable(&notes);
    assert_eq!(
        u.toast,
        Toast::Unnested {
            count: 1,
            under: Some("Plan it".into())
        }
    );
    assert_eq!(field(&w, "a1", "parent"), json!(null));
    let o = order_of(&w, "a1");
    assert!("a1" < o.as_str() && o.as_str() < "a2", "{o}");
    // Its own subtask stays under it.
    assert_eq!(field(&w, "a2", "parent"), json!("a1"));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a1", "parent"), json!("a"));
    assert_eq!(order_of(&w, "a1"), "a0");
    // A grandchild comes out unpinned.
    let notes = drop_in(&mut w, "a2", "none", Place::Start);
    undoable(&notes);
    assert_eq!(field(&w, "a2", "parent"), json!(null));
    assert_eq!(field(&w, "a2", "pinnedAt"), json!(null));
    assert!(order_of(&w, "a2").as_str() < "a0");
}

// Only out of an open task of this list (the web's `canDragOut`).
// @feature:tasks.unnest
#[test]
fn drop_takes_no_subtask_out_of_a_completed_or_other_lists_task_nor_a_done_one() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            ordered(
                "a",
                "a0",
                &json!({ "completedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            ordered("a1", "a0", &json!({ "parent": "a" })),
            ordered("b", "a1", &json!({})),
            ordered(
                "b1",
                "a0",
                &json!({ "parent": "b", "completedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            item("o", "l2", &json!({ "order": "a0" })),
            ordered("o1", "a0", &json!({ "parent": "o" })),
            ordered(
                "p",
                "a2",
                &json!({ "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            ordered("p1", "a0", &json!({ "parent": "p" })),
        ],
        &json!("unset"),
    );
    for id in ["a1", "b1", "o1"] {
        drop_in(&mut w, id, "none", Place::Start);
        assert_ne!(field(&w, id, "parent"), json!(null), "{id}");
    }
    // One under a pinned task (which shows under Pinned) does come out, into that one's section.
    undoable(&drop_in(&mut w, "p1", "none", Place::Start));
    assert_eq!(field(&w, "p1", "parent"), json!(null));
}

#[test]
fn make_it_a_task_puts_a_subtask_after_its_top_ancestor_or_keeps_one_apart_where_it_shows() {
    let mut w = world(
        &[
            list("l1"),
            section("s1", "l1"),
            section("s2", "l1"),
            item("p", "l1", &json!({ "order": "a1", "section": "s1" })),
            item("r", "l1", &json!({ "order": "a2", "section": "s2" })),
            item("q", "l1", &json!({ "order": "a3", "section": "s1" })),
            item(
                "c",
                "l1",
                &json!({ "order": "b0", "section": "s1", "parent": "p", "title": "[Call](https://example.com) mum" }),
            ),
            item(
                "d",
                "l1",
                &json!({ "order": "b1", "section": "s1", "parent": "c", "pinnedAt": "2026-01-01T00:00:00.000Z" }),
            ),
            item(
                "e",
                "l1",
                &json!({ "order": "b2", "section": "s2", "parent": "p" }),
            ),
            item("plain", "l1", &json!({ "order": "a4", "section": "s1" })),
        ],
        &json!("unset"),
    );
    // A nested one: after its top ancestor, before the next open top-level task in its section.
    let notes = w.batch(BatchEvent::Unnest {
        now: NOON,
        ids: vec!["d".into(), "plain".into()],
    });
    done_well(&notes);
    let u = undoable(&notes);
    assert_eq!(
        u.toast,
        Toast::Unnested {
            count: 1,
            under: Some("Call mum".into())
        }
    );
    let d = w.fields("d");
    assert_eq!(d["parent"], Value::Null);
    assert_eq!(d["pinnedAt"], Value::Null);
    assert_eq!(d["section"], json!("s1"));
    let order = d["order"].as_str().unwrap().to_owned();
    assert!(order.as_str() > "a1" && order.as_str() < "a3", "{order}");
    assert_eq!(w.fields("plain")["order"], json!("a4"));
    // Undo puts it back under its parent, pinned again.
    done_well(&w.batch(BatchEvent::Undo {
        now: NOON,
        undo: u.undo,
    }));
    let d = w.fields("d");
    assert_eq!(d["parent"], json!("c"));
    assert_eq!(d["order"], json!("b1"));
    assert_eq!(d["pinnedAt"], json!("2026-01-01T00:00:00.000Z"));
    // Several: one apart from its parent stays where it shows; the toast counts them.
    let notes = w.batch(BatchEvent::Unnest {
        now: NOON,
        ids: vec!["e".into(), "c".into()],
    });
    done_well(&notes);
    assert_eq!(
        undoable(&notes).toast,
        Toast::Unnested {
            count: 2,
            under: None
        }
    );
    let e = w.fields("e");
    assert_eq!(
        (&e["parent"], &e["section"], &e["order"]),
        (&Value::Null, &json!("s2"), &json!("b2"))
    );
    let c = w.fields("c");
    assert_eq!(c["parent"], Value::Null);
    assert!(c["order"].as_str().unwrap() > "a1" && c["order"].as_str().unwrap() < "a3");
}

#[test]
fn the_unnest_event_as_json() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "unnest", "now": 1, "ids": ["a"] }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Unnest {
            now: 1,
            ids: vec!["a".into()]
        })
    );
}

// @feature:tasks.reschedule
#[test]
fn reschedule_moves_todays_overdue_dates_to_the_day_keeping_their_time_with_undo() {
    let pin = "2026-12-01T00:00:00.000Z";
    let mut w = world(
        &[
            list("l1"),
            // Today is 2026-12-16.
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:30" }, "deadline": { "date": "2026-12-20", "time": null } }),
            ),
            item(
                "b",
                "l1",
                &json!({ "deadline": { "date": "2026-12-14", "time": "17:00" }, "snoozedUntil": "2026-12-17T08:00:00.000Z" }),
            ),
            item(
                "c",
                "l1",
                &json!({ "start": { "date": "2026-12-15", "time": null }, "evening": true }),
            ),
            item(
                "p",
                "l1",
                &json!({ "start": { "date": "2026-12-01", "time": null }, "pinnedAt": pin }),
            ),
            // A note, a done one and one of today stay.
            item(
                "n",
                "l1",
                &json!({ "kind": "note", "start": { "date": "2026-12-01", "time": null } }),
            ),
            item(
                "d",
                "l1",
                &json!({ "start": { "date": "2026-12-01", "time": null }, "completedAt": pin }),
            ),
            item(
                "t",
                "l1",
                &json!({ "start": { "date": "2026-12-16", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    let to = |to: RescheduleTo| BatchEvent::Reschedule { now: NOON, to };
    let u = undoable(&w.batch(to(RescheduleTo::Tomorrow)));
    assert!(matches!(
        u.toast,
        Toast::Rescheduled {
            count: 4,
            day: Some(_)
        }
    ));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-17", "time": "09:30" })
    );
    assert_eq!(
        field(&w, "a", "deadline"),
        json!({ "date": "2026-12-20", "time": null })
    );
    assert_eq!(
        field(&w, "b", "deadline"),
        json!({ "date": "2026-12-17", "time": "17:00" })
    );
    assert_eq!(field(&w, "b", "snoozedUntil"), Value::Null);
    assert_eq!(
        field(&w, "c", "start"),
        json!({ "date": "2026-12-17", "time": null })
    );
    assert_eq!(field(&w, "c", "evening"), json!(false));
    assert_eq!(
        field(&w, "p", "start"),
        json!({ "date": "2026-12-17", "time": null })
    );
    for (id, date) in [
        ("n", "2026-12-01"),
        ("d", "2026-12-01"),
        ("t", "2026-12-16"),
    ] {
        assert_eq!(field(&w, id, "start")["date"], json!(date), "{id}");
    }
    // Undo puts every one back as it was.
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-10", "time": "09:30" })
    );
    assert_eq!(
        field(&w, "b", "snoozedUntil"),
        json!("2026-12-17T08:00:00.000Z")
    );
    assert_eq!(field(&w, "c", "evening"), json!(true));
    // Next week is the next Monday; a day of the calendar is that day.
    undoable(&w.batch(to(RescheduleTo::NextWeek)));
    assert_eq!(field(&w, "p", "start")["date"], json!("2026-12-21"));
    // Nothing overdue now: nothing to undo.
    assert!(undoable_none(&w.batch(to(RescheduleTo::Today))));
}

// @feature:tasks.reschedule
#[test]
fn reschedule_on_a_day_and_today_and_its_event_as_json() {
    let mut w = world(
        &[
            list("l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": null } }),
            ),
        ],
        &json!("unset"),
    );
    undoable(&w.batch(BatchEvent::Reschedule {
        now: NOON,
        to: RescheduleTo::Today,
    }));
    assert_eq!(field(&w, "a", "start")["date"], json!("2026-12-16"));
    let e: Event = serde_json::from_value(json!({
        "feature": "batch", "event": "reschedule", "now": 1, "to": { "on": "2027-01-05" }
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Reschedule {
            now: 1,
            to: RescheduleTo::On("2027-01-05".into())
        })
    );
    let e: Event = serde_json::from_value(
        json!({ "feature": "batch", "event": "reschedule", "now": 1, "to": "nextWeek" }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Batch(BatchEvent::Reschedule {
            now: 1,
            to: RescheduleTo::NextWeek
        })
    );
}

/// An area: a list of kind `area`.
fn area_list(id: &str) -> LocalRecord {
    let mut r = list(id);
    let p = r.payload.as_mut().unwrap();
    p["fields"]["kind"] = json!("area");
    r
}

// On an area's page, its own tasks are dragged as a list's are; its lists' rows take no drop.
// @feature:areas.page
#[test]
fn drop_on_an_areas_page_moves_its_own_tasks_alone() {
    let mut inner = list("l2");
    inner.payload.as_mut().unwrap()["fields"]["parent"] = json!("home");
    let mut w = world(
        &[
            area_list("home"),
            inner,
            item("a", "home", &json!({ "order": "a0" })),
            item("b", "home", &json!({ "order": "a1" })),
            item("o", "l2", &json!({ "order": "a0" })),
        ],
        &json!("unset"),
    );
    let key = ScreenKey::List {
        id: "home".into(),
        look: ensydo_core::screens::list::ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key }));
    w.settle();
    let notes = w.batch(BatchEvent::Drop {
        now: NOON,
        id: "b".into(),
        list_id: "home".into(),
        part: "none".into(),
        place: Place::Before("a".into()),
        // Selected with it, another list's task stays as it is.
        with: vec!["o".into()],
    });
    done_well(&notes);
    assert!(order_of(&w, "b") < order_of(&w, "a"));
    assert_eq!(order_of(&w, "o"), "a0");
    let notes = w.batch(BatchEvent::Drop {
        now: NOON,
        id: "o".into(),
        list_id: "home".into(),
        part: "list:l2".into(),
        place: Place::Start,
        with: vec![],
    });
    assert!(wrote(&notes).is_empty());
}

fn quick(id: &str, to: &str) -> BatchEvent {
    BatchEvent::Quick {
        now: NOON,
        id: id.into(),
        to: to.into(),
        picked: Vec::new(),
    }
}

#[test]
fn quick_edit_with_others_selected_sets_it_on_all_of_them() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-20", "time": "09:30" } }),
            ),
            item("b", "l1", &json!({})),
            item("c", "l1", &json!({})),
        ],
        &json!("unset"),
    );
    let with = |to: &str, picked: &[&str]| BatchEvent::Quick {
        now: NOON,
        id: "a".into(),
        to: to.into(),
        picked: picked.iter().map(|p| (*p).to_owned()).collect(),
    };
    done_well(&w.batch(with("tomorrow", &["a", "b"])));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-17", "time": "09:30" })
    );
    assert_eq!(
        field(&w, "b", "start"),
        json!({ "date": "2026-12-17", "time": null })
    );
    assert_eq!(field(&w, "c", "start"), json!(null));
    done_well(&w.batch(with("p2", &["a", "b"])));
    assert_eq!(
        (field(&w, "a", "priority"), field(&w, "b", "priority")),
        (json!(2), json!(2))
    );
    // The dragged one not among them: only it.
    done_well(&w.batch(with("p3", &["b", "c"])));
    assert_eq!(
        (field(&w, "a", "priority"), field(&w, "b", "priority")),
        (json!(3), json!(2))
    );
    done_well(&w.batch(with("done", &["a", "b"])));
    assert!(field(&w, "a", "completedAt").is_string() && field(&w, "b", "completedAt").is_string());
}

#[test]
fn quick_edit_offers_the_common_changes_and_greys_what_the_task_has() {
    use ensydo_core::screens::quick_edit::GroupKind;
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l2"),
            item(
                "a",
                "l1",
                &json!({ "priority": 2, "start": { "date": "2026-12-16", "time": null } }),
            ),
            item("b", "l2", &json!({ "section": "s1" })),
        ],
        &json!("unset"),
    );
    let read = |w: &mut World, id: &str| {
        let key = ScreenKey::QuickEdit { id: id.into() };
        w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        w.settle();
        match w.core.screen(&key) {
            Some(Screen::QuickEdit(q)) => q.as_ref().clone(),
            other => panic!("{other:?}"),
        }
    };
    let ids = |g: &ensydo_core::screens::quick_edit::QuickGroup| -> Vec<(String, bool)> {
        g.options
            .iter()
            .map(|o| (o.id.clone(), o.current))
            .collect()
    };
    let a = read(&mut w, "a");
    let kinds: Vec<_> = a.groups.iter().map(|g| g.kind).collect();
    assert_eq!(
        kinds,
        [GroupKind::When, GroupKind::Priority, GroupKind::Move]
    );
    // Today (the 16th) is its day; next week never counts as had.
    let s = |v: &[(&str, bool)]| {
        v.iter()
            .map(|(i, c)| ((*i).to_owned(), *c))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        ids(&a.groups[0]),
        s(&[
            ("today", true),
            ("tomorrow", false),
            ("week", false),
            ("nodate", false)
        ])
    );
    assert_eq!(
        ids(&a.groups[1]),
        s(&[("p3", false), ("p2", true), ("p1", false), ("p0", false)])
    );
    assert_eq!(ids(&a.groups[2]), s(&[("l:l1", true), ("l:l2", false)]));
    assert_eq!(a.groups[2].options[1].name.as_deref(), Some("l2"));
    // A list with sections: its sections, No section first.
    let b = read(&mut w, "b");
    assert_eq!(b.groups[2].kind, GroupKind::Section);
    assert_eq!(ids(&b.groups[2]), s(&[("s:", false), ("s:s1", true)]));
    assert_eq!(ids(&b.groups[0])[3], ("nodate".to_owned(), true));
    assert!(read(&mut w, "gone").groups.is_empty());
}

#[test]
fn quick_edit_sets_the_option_let_go_on() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l1"),
            item(
                "a",
                "l1",
                &json!({ "priority": 1, "start": { "date": "2026-12-20", "time": "09:30" } }),
            ),
        ],
        &json!("unset"),
    );
    // When: the day, keeping its time (today is Wednesday the 16th: next week is the 21st).
    let u = undoable(&w.batch(quick("a", "tomorrow")));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-17", "time": "09:30" })
    );
    assert!(matches!(u.toast, Toast::DroppedDay { day: Some(_) }));
    undoable(&w.batch(quick("a", "week")));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-21", "time": "09:30" })
    );
    // Priority: set, with its toast and Undo; the one it has, nothing.
    let u = undoable(&w.batch(quick("a", "p3")));
    assert_eq!(field(&w, "a", "priority"), json!(3));
    assert_eq!(u.toast, Toast::DroppedPriority { level: 3 });
    assert!(undoable_none(&w.batch(quick("a", "p3"))));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "priority"), json!(1));
    // A section of its list, and back to none.
    done_well(&w.batch(quick("a", "s:s1")));
    assert_eq!(field(&w, "a", "section"), json!("s1"));
    done_well(&w.batch(quick("a", "s:")));
    assert_eq!(field(&w, "a", "section"), json!(null));
    // Its own list: nothing; another: moved there.
    assert!(wrote(&w.batch(quick("a", "l:l1"))).is_empty());
    assert!(wrote(&w.batch(quick("a", "nonsense"))).is_empty());
    let notes = w.batch(quick("a", "l:l2"));
    done_well(&notes);
    assert_eq!(in_list(&w, "l2").len(), 1);
    // Done completes it.
    let moved = w
        .records
        .values()
        .find(|r| r.space_id == "l2" && r.payload.as_ref().is_some_and(|p| p["type"] == "item"))
        .map(|r| r.id.clone())
        .unwrap();
    done_well(&w.batch(quick(&moved, "done")));
    assert!(field(&w, &moved, "completedAt").is_string());
    // The shell sends it as JSON.
    let sent: BatchEvent = serde_json::from_value(json!({
        "event": "quick", "now": NOON, "id": "a", "to": "p2"
    }))
    .expect("quick");
    assert_eq!(sent, quick("a", "p2"));
}

// @feature:tasks.quick-edit
#[test]
fn quick_edit_undoes_a_day_a_section_a_move_and_a_done() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l1"),
            item(
                "a",
                "l1",
                &json!({ "start": { "date": "2026-12-20", "time": "09:30" } }),
            ),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(quick("a", "nodate")));
    assert_eq!(field(&w, "a", "start"), json!(null));
    done_well(&undo(&mut w, &u));
    assert_eq!(
        field(&w, "a", "start"),
        json!({ "date": "2026-12-20", "time": "09:30" })
    );
    let u = undoable(&w.batch(quick("a", "s:s1")));
    assert_eq!(field(&w, "a", "section"), json!("s1"));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "a", "section"), json!(null));
    let u = undoable(&w.batch(quick("a", "done")));
    assert!(field(&w, "a", "completedAt").is_string());
    // Done again on a done one: nothing.
    assert!(wrote(&w.batch(quick("a", "done"))).is_empty());
    done_well(&undo(&mut w, &u));
    assert!(!field(&w, "a", "completedAt").is_string());
    let u = undoable(&w.batch(quick("a", "l:l2")));
    assert_eq!((in_list(&w, "l1").len(), in_list(&w, "l2").len()), (0, 1));
    done_well(&undo(&mut w, &u));
    assert_eq!((in_list(&w, "l1").len(), in_list(&w, "l2").len()), (1, 0));
}

// A note takes Quick edit's days, next week and no date too (Upcoming's groups give it none).
// @feature:tasks.quick-edit
#[test]
fn quick_edit_gives_a_note_any_day() {
    let mut w = world(
        &[list("l1"), item("n", "l1", &json!({ "kind": "note" }))],
        &json!("unset"),
    );
    done_well(&w.batch(quick("n", "week")));
    assert_eq!(
        field(&w, "n", "start"),
        json!({ "date": "2026-12-21", "time": null })
    );
    done_well(&w.batch(quick("n", "nodate")));
    assert_eq!(field(&w, "n", "start"), json!(null));
}

// @feature:tasks.quick-edit
#[test]
fn quick_edit_moves_all_the_selected_and_a_subtask_alone() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            list("l3"),
            section("s1", "l1"),
            item("a", "l1", &json!({})),
            item("b", "l1", &json!({})),
            item("c", "l2", &json!({})),
            item("k", "l1", &json!({ "parent": "b" })),
        ],
        &json!("unset"),
    );
    let with = |id: &str, to: &str, picked: &[&str]| BatchEvent::Quick {
        now: NOON,
        id: id.into(),
        to: to.into(),
        picked: picked.iter().map(|p| (*p).to_owned()).collect(),
    };
    // A subtask dragged with others selected goes alone.
    done_well(&w.batch(with("k", "p3", &["k", "a"])));
    assert_eq!(
        (field(&w, "k", "priority"), field(&w, "a", "priority")),
        (json!(3), json!(null))
    );
    // A section of the dragged one's list, for all of them.
    done_well(&w.batch(with("a", "s:s1", &["a", "b"])));
    assert_eq!(
        (field(&w, "a", "section"), field(&w, "b", "section")),
        (json!("s1"), json!("s1"))
    );
    // From two lists into a third, the one in the dragged one's list included.
    let u = undoable(&w.batch(with("a", "l:l3", &["a", "c"])));
    assert_eq!(
        (
            in_list(&w, "l1").len(),
            in_list(&w, "l2").len(),
            in_list(&w, "l3").len()
        ),
        (2, 0, 2)
    );
    done_well(&undo(&mut w, &u));
    assert_eq!((in_list(&w, "l2").len(), in_list(&w, "l3").len()), (1, 0));
}

// @feature:tasks.quick-edit
#[test]
fn quick_edit_moved_to_a_shared_list_keeps_only_its_members_assignees() {
    let mut w = assigned();
    l2_has(&mut w, 2);
    w.members = (200, people(&["u1", "u3"]));
    done_well(&w.batch(quick("b", "l:l2")));
    done_well(&w.batch(quick("a", "l:l2")));
    assert_eq!(assignees_in_l2(&w), [json!("u3"), Value::Null]);
}

/// `a` as another device has just moved it to `l2`: a new task there that names it, with what the
/// move set, and nothing left at the old ID.
fn moved(fields: &Value) -> World {
    let mut f = json!({ "formerIds": ["a"], "section": "s2", "title": "moved" });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    let records = [
        list("l1"),
        list("l2"),
        section("s2", "l2"),
        item("b", "l2", &f),
    ];
    world(&records, &json!("unset"))
}

/// A tap that comes with (or right after) another device's move reaches the task where it is: it
/// did nothing before, and what was typed made a second task with nothing else in it (xPVCgqqw).
#[test]
fn a_tap_on_a_task_another_device_has_just_moved_reaches_it() {
    let tap = |fields: Value, event: Value| {
        let mut w = moved(&fields);
        let mut e = event;
        e["now"] = json!(NOON);
        w.event(serde_json::from_value(e).unwrap());
        w.settle();
        let error = |n: &SyncOp| matches!(n, SyncOp::Done { error: Some(_), .. });
        assert!(!w.notes.iter().any(error), "{:?}", w.notes);
        assert!(w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
        assert!(!w.records.contains_key("a"), "a second task");
        w
    };
    let batch = |event: &str| json!({ "feature": "batch", "event": event, "ids": ["a", "b"] });
    let one = |feature: &str, event: &str, more: Value| {
        let mut e = json!({ "feature": feature, "event": event });
        e.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        e
    };
    let b = tap(json!({}), batch("complete")).fields("b");
    assert!(b["completedAt"].is_string(), "{b}");
    let b = tap(json!({}), batch("trash")).fields("b");
    assert!(b["deletedAt"].is_string(), "{b}");
    let mut priority = batch("priority");
    priority["priority"] = json!(2);
    assert_eq!(tap(json!({}), priority).fields("b")["priority"], json!(2));
    let mut day = one("batch", "dropDay", json!({ "id": "a" }));
    day["day"] = json!("tomorrow");
    let b = tap(json!({}), day).fields("b");
    assert_eq!(b["start"]["date"], json!("2026-12-17"), "{b}");
    // Twice the same task: a repeating one moves on once.
    let daily = json!({ "start": { "date": "2026-12-16", "time": null },
                        "repeat": { "freq": "daily", "interval": 1 } });
    let b = tap(daily.clone(), batch("complete")).fields("b");
    assert_eq!(b["start"]["date"], json!("2026-12-17"));

    let line = one("checklist", "add", json!({ "id": "a", "text": "milk" }));
    let b = tap(json!({ "checklistMode": true }), line).fields("b");
    assert!(b["checklist"].to_string().contains("milk"), "{b}");

    let w = tap(
        json!({}),
        one("comments", "add", json!({ "taskId": "a", "body": "hello" })),
    );
    let comment = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "comment");
    let c = w.records.values().find(comment).unwrap();
    assert_eq!(c.space_id, "l2");
    assert_eq!(c.payload.as_ref().unwrap()["fields"]["item"], json!("b"));

    // A subtask still being typed as the card closes (8nq2R9Xq): in its list and section.
    let w = tap(
        json!({}),
        one("add", "subtask", json!({ "parent": "a", "text": "Pack" })),
    );
    let pack = |r: &&LocalRecord| {
        let fields = r.payload.as_ref().and_then(|p| p.get("fields"));
        fields.and_then(|f| f.get("title")) == Some(&json!("Pack"))
    };
    let sub = w.records.values().find(pack).expect("the subtask");
    assert_eq!(sub.space_id, "l2");
    let f = w.fields(&sub.id);
    assert_eq!((&f["parent"], &f["section"]), (&json!("b"), &json!("s2")));

    let done = one("reminder", "done", json!({ "id": "a", "occ": "" }));
    let b = tap(json!({}), done).fields("b");
    assert!(b["completedAt"].is_string(), "{b}");
}

/// What's typed goes to where the task is now, without what belonged to the list it's gone from.
#[test]
fn a_title_typed_on_a_task_another_device_has_just_moved_is_its_title() {
    let write = |fields: Value| {
        let mut w = moved(&json!({ "body": "notes" }));
        w.event(
            serde_json::from_value(json!({
                "feature": "sync", "event": "write", "now": NOON,
                "record": { "spaceId": "l1", "id": "a", "keyId": "" }, "fields": fields,
            }))
            .unwrap(),
        );
        w.settle();
        assert!(!w.records.contains_key("a"), "a second task");
        assert_eq!(w.records["b"].space_id, "l2");
        // The screens read again what's named here.
        let wrote = |n: &SyncOp| matches!(n, SyncOp::Done { call: Call::Write { id }, error: None } if id == "b");
        assert!(w.notes.iter().any(wrote), "{:?}", w.notes);
        w.fields("b")
    };
    let b = write(json!({ "title": "typed", "section": "s1" }));
    assert_eq!(b["title"], json!("typed"));
    assert_eq!(b["body"], json!("notes"));
    assert_eq!(b["section"], json!("s2"));
}

/// A move means the task as it was seen in its list: one that's elsewhere by now stays there.
#[test]
fn a_task_another_device_has_just_moved_is_not_moved_again() {
    let mut w = moved(&json!({}));
    w.batch(move_to("l1", None, &["a"]));
    assert_eq!(w.records["b"].space_id, "l2");
    assert!(!w.records.contains_key("a"));
}

/// Another device's change of record `id`, come by sync.
fn came(w: &mut World, id: &str, fields: &Value) {
    let f = w.records.get_mut(id).unwrap().payload.as_mut().unwrap();
    for (k, v) in fields.as_object().unwrap() {
        f["fields"][k] = v.clone();
    }
}

// @feature:tasks.reschedule
#[test]
fn undo_leaves_alone_what_was_changed_again_since() {
    let day = |date: &str| json!({ "date": date, "time": null });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "priority": 1 })),
            item("b", "l1", &json!({ "priority": 1 })),
            item(
                "r",
                "l1",
                &json!({ "start": day("2026-12-16"), "deadline": day("2026-12-18"),
                         "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        priority: 3,
    });
    came(&mut w, "a", &json!({ "priority": 2 }));
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("a")["priority"], json!(2));
    assert_eq!(w.fields("b")["priority"], json!(1));

    let notes = w.batch(BatchEvent::Complete {
        now: NOON,
        ids: vec!["r".into()],
    });
    assert_eq!(w.fields("r")["start"], day("2026-12-17"));
    came(&mut w, "r", &json!({ "deadline": day("2027-01-20") }));
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("r")["start"], day("2026-12-16"));
    assert_eq!(w.fields("r")["deadline"], day("2027-01-20"));
}

/// A field the task didn't have before the Done is known too.
// @feature:tasks.complete
#[test]
fn undo_of_a_done_keeps_a_deadline_first_set_since() {
    let day = |date: &str| json!({ "date": date, "time": null });
    let mut w = world(
        &[
            list("l1"),
            item(
                "r",
                "l1",
                &json!({ "start": day("2026-12-16"), "repeat": { "freq": "daily", "interval": 1 } }),
            ),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Complete {
        now: NOON,
        ids: vec!["r".into()],
    });
    came(&mut w, "r", &json!({ "deadline": day("2027-01-20") }));
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("r")["start"], day("2026-12-16"));
    assert_eq!(w.fields("r")["deadline"], day("2027-01-20"));
}

// @feature:tasks.reschedule
#[test]
fn undo_of_a_date_changed_since_keeps_its_reminder() {
    let at = |date: &str| json!({ "date": date, "time": "09:30" });
    let mut w = world(&[list("l1"), item("a", "l1", &json!({}))], &json!(15));
    let notes = w.batch(BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: Some(at("2026-12-20")),
    });
    assert_eq!(w.fields("a")["reminders"], json!([15]));
    came(&mut w, "a", &json!({ "start": at("2026-12-22") }));
    nothing_to_do(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("a")["start"], at("2026-12-22"));
    assert_eq!(w.fields("a")["reminders"], json!([15]));
}

// @feature:tasks.reschedule
#[test]
fn undo_of_a_date_changed_since_doesnt_put_it_back_to_someday() {
    let day = |date: &str| json!({ "date": date, "time": null });
    let snoozed = "2026-12-16T15:00:00.000Z";
    let was = json!({ "start": day("2026-12-16"), "snoozedUntil": snoozed });
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "someday": true })),
            item("b", "l1", &was),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::When {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        edit: ensydo_core::features::when::Edit::Start {
            date: "2026-12-20".into(),
        },
    });
    for id in ["a", "b"] {
        assert_eq!(w.fields(id)["start"], day("2026-12-20"));
        came(&mut w, id, &json!({ "start": day("2026-12-22") }));
    }
    nothing_to_do(&undo(&mut w, &undoable(&notes)));
    for id in ["a", "b"] {
        let f = w.fields(id);
        assert_eq!(f["start"], day("2026-12-22"));
        assert_ne!(f["someday"], json!(true));
        assert!(f["snoozedUntil"].is_null());
    }
}

// @feature:tasks.reschedule
#[test]
fn undo_goes_on_without_a_task_deleted_for_good_since() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "priority": 1 })),
            item("b", "l1", &json!({ "priority": 1 })),
        ],
        &json!("unset"),
    );
    let notes = w.batch(BatchEvent::Priority {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        priority: 3,
    });
    w.records.remove("a");
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("b")["priority"], json!(1));
}

// @feature:tasks.move
#[test]
fn undo_of_a_move_keeps_what_the_task_was_turned_into_since() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            section("s1", "l1"),
            item("a", "l1", &json!({ "section": "s1" })),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(move_to("l2", None, &["a"])));
    let Toast::Moved {
        task: Some(copy), ..
    } = &u.toast
    else {
        panic!("{:?}", u.toast)
    };
    let copy = copy.clone();
    came(&mut w, &copy, &json!({ "kind": "note" }));
    done_well(&undo(&mut w, &u));
    let back = in_list(&w, "l1");
    assert_eq!(back.len(), 1);
    assert_eq!(back[0]["section"], json!("s1"));
    assert_eq!(back[0]["kind"], json!("note"));
}

// @feature:tags.settings
#[test]
fn undo_of_a_tags_rename_keeps_the_tags_and_colours_that_came_since() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({ "tags": ["work", "home"] })),
        ],
        &json!(null),
    );
    let sid = settings_id(&w);
    came(&mut w, &sid, &json!({ "tagColors": { "work": "red" } }));
    let notes = w.batch(BatchEvent::RenameTag {
        now: NOON,
        from: "work".into(),
        to: "job".into(),
    });
    // "home" taken off and "urgent" put on elsewhere, "urgent" with a colour.
    came(&mut w, "a", &json!({ "tags": ["job", "urgent"] }));
    came(
        &mut w,
        &sid,
        &json!({ "tagColors": { "job": "red", "urgent": "blue" } }),
    );
    done_well(&undo(&mut w, &undoable(&notes)));
    assert_eq!(w.fields("a")["tags"], json!(["urgent", "work"]));
    assert_eq!(
        w.fields(&sid)["tagColors"],
        json!({ "work": "red", "urgent": "blue" })
    );
}

/// A task with nothing but what each has, and `more`.
fn bare(id: &str, more: &Value) -> LocalRecord {
    let mut r = item(id, "l1", &json!({ "order": "a0" }));
    let fields = r.payload.as_mut().unwrap().get_mut("fields").unwrap();
    let fields = fields.as_object_mut().unwrap();
    fields.extend(more.as_object().unwrap().clone());
    if more.get("kind").is_none() {
        fields.remove("kind");
    }
    r
}

/// Task `a` with `more` after `e` (which writes its `key`) and its Undo: what `key` is then.
/// The store takes only what parses (`parses`).
fn back_from(more: &Value, key: &str, e: BatchEvent) -> Value {
    let mut w = world(&[list("l1"), bare("a", more)], &json!(15));
    assert!(w.fields("a").get(key).is_none(), "{key} is there");
    let u = undoable(&w.batch(e));
    assert!(!field(&w, "a", key).is_null(), "{key} isn't written");
    done_well(&undo(&mut w, &u));
    field(&w, "a", key)
}

/// `a` (and `with`) dragged from one group's column of a board to another's.
fn dragged(from: &Value, to: &Value, with: &[&str]) -> BatchEvent {
    serde_json::from_value(json!({
        "event": "dropColumn", "now": NOON, "id": "a", "with": with,
        "from": { "kind": "group", "group": from }, "to": { "kind": "group", "group": to },
    }))
    .unwrap()
}

/// The board's column of a priority.
fn of_priority(priority: u8) -> Value {
    json!({ "kind": "priority", "priority": priority })
}

#[test]
fn undo_puts_back_the_kind_of_a_task_without_one() {
    let e = turn(ItemKind::Note, &["a"], &[]);
    assert_eq!(back_from(&json!({}), "kind", e), json!("task"));
}

#[test]
fn undo_puts_back_the_priority_of_a_task_without_one() {
    let priority = |ids: &[&str]| BatchEvent::Priority {
        now: NOON,
        ids: ids.iter().map(|&s| s.into()).collect(),
        priority: 2,
    };
    for e in [
        priority(&["a"]),
        quick("a", "p3"),
        dragged(&of_priority(0), &of_priority(2), &[]),
        dragged(&of_priority(0), &of_priority(2), &["gone"]),
    ] {
        assert_eq!(back_from(&json!({}), "priority", e), json!(0));
    }
}

#[test]
fn undo_puts_back_someday_of_a_task_without_it() {
    let e = when(&["a"], &json!({ "edit": "someday" }));
    assert_eq!(back_from(&json!({}), "someday", e), json!(false));
}

#[test]
fn undo_puts_back_the_evening_of_a_task_without_it() {
    let dropped = BatchEvent::DropToday {
        now: NOON,
        id: "a".into(),
        to: TodayDrop::Evening,
    };
    let picked = when(
        &["a"],
        &json!({ "edit": "quick", "date": "2026-12-16", "evening": true }),
    );
    for e in [dropped, picked] {
        assert_eq!(back_from(&json!({}), "evening", e), json!(false));
    }
}

#[test]
fn undo_puts_back_the_reminders_of_a_task_without_any() {
    let timed = BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: Some(json!({ "date": "2026-12-20", "time": "18:00" })),
    };
    assert_eq!(back_from(&json!({}), "reminders", timed), json!([]));
}

#[test]
fn undo_puts_back_the_deadline_reminders_of_a_task_without_any() {
    let e = when(
        &["a"],
        &json!({ "edit": "reminder", "which": "deadline", "minutes": 60, "on": true }),
    );
    let due = json!({ "deadline": { "date": "2026-12-20", "time": "18:00" } });
    assert_eq!(back_from(&due, "deadlineReminders", e), json!([]));
}

#[test]
fn undo_puts_back_the_tags_of_a_task_without_any() {
    let e = dragged(
        &json!({ "kind": "noTag" }),
        &json!({ "kind": "tag", "tag": "Home" }),
        &[],
    );
    assert_eq!(back_from(&json!({}), "tags", e), json!([]));
}

#[test]
fn undo_of_a_wont_do_puts_back_cancelled_of_a_task_without_it() {
    let e = BatchEvent::WontDo {
        now: NOON,
        ids: vec!["a".into()],
        series: false,
    };
    let done = json!({ "completedAt": "2026-12-01T10:00:00.000Z" });
    assert_eq!(back_from(&done, "cancelled", e), json!(false));
}

#[test]
fn undo_of_a_date_puts_back_a_start_that_may_be_null_as_null() {
    let e = BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into()],
        start: Some(json!({ "date": "2026-12-20", "time": null })),
    };
    assert_eq!(back_from(&json!({}), "start", e), Value::Null);
}

#[test]
fn undo_of_a_move_into_a_notebook_puts_back_the_kind_of_a_task_without_one() {
    let mut w = world(
        &[
            list("l1"),
            list("l2"),
            bare("a", &json!({})),
            bare("a1", &json!({ "parent": "a" })),
        ],
        &json!("unset"),
    );
    let u = undoable(&w.batch(BatchEvent::Move {
        now: NOON,
        ids: vec!["a".into()],
        list_id: "l2".into(),
        section: None,
        notebook: true,
        members: None,
    }));
    let kinds = |w: &World, list: &str| -> Vec<Value> {
        let all = in_list(w, list);
        all.iter().map(|f| f["kind"].clone()).collect()
    };
    assert_eq!(kinds(&w, "l2"), vec![json!("note"), json!("note")]);
    done_well(&undo(&mut w, &u));
    assert_eq!(kinds(&w, "l1"), vec![json!("task"), json!("task")]);
}

/// Every action with an Undo, on tasks with nothing but what each has: the store takes only what
/// parses (`parses`), and each task reads as it did before.
#[test]
fn every_undo_writes_what_parses() {
    let day = json!({ "date": "2026-12-20", "time": "18:00" });
    let daily = json!({ "start": { "date": "2026-12-16", "time": null },
                        "repeat": { "freq": "daily", "interval": 1 } });
    let past = json!({ "date": "2026-12-10", "time": null });
    let e = |more: &Value| -> BatchEvent {
        let mut e = json!({ "now": NOON, "ids": ["a", "b"] });
        e.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        serde_json::from_value(e).unwrap()
    };
    let edit = |more: &Value| when(&["a", "b"], more);
    let column = |from: &Value, to: &Value, with: &[&str]| -> BatchEvent {
        e(&json!({ "event": "dropColumn", "id": "a", "from": from, "to": to, "with": with }))
    };
    let priority =
        |n: u8| json!({ "kind": "group", "group": { "kind": "priority", "priority": n } });
    let none = json!({});
    let cases: Vec<(&Value, BatchEvent)> = vec![
        (&none, e(&json!({ "event": "complete" }))),
        (&daily, e(&json!({ "event": "complete" }))),
        (&none, e(&json!({ "event": "wontDo" }))),
        (&daily, e(&json!({ "event": "wontDo" }))),
        (&daily, e(&json!({ "event": "wontDo", "series": true }))),
        (&daily, e(&json!({ "event": "skip" }))),
        (&none, e(&json!({ "event": "trash" }))),
        (&none, e(&json!({ "event": "date", "start": day }))),
        (&daily, e(&json!({ "event": "date", "start": null }))),
        (
            &none,
            e(&json!({ "event": "move", "listId": "l1", "section": "s1" })),
        ),
        (&none, e(&json!({ "event": "move", "listId": "l2" }))),
        (
            &none,
            e(&json!({ "event": "move", "listId": "l2", "notebook": true })),
        ),
        (
            &none,
            e(&json!({ "event": "dropDay", "id": "a", "day": "today" })),
        ),
        (
            &none,
            e(&json!({ "event": "dropDay", "id": "a", "day": "later" })),
        ),
        (
            &daily,
            e(&json!({ "event": "dropDay", "id": "a", "day": "none" })),
        ),
        (
            &none,
            e(&json!({ "event": "dropToday", "id": "a", "to": "evening" })),
        ),
        (
            &none,
            e(&json!({ "event": "quick", "id": "a", "to": "tomorrow" })),
        ),
        (
            &none,
            e(&json!({ "event": "quick", "id": "a", "to": "p1" })),
        ),
        (&none, column(&priority(0), &priority(2), &[])),
        (&none, column(&priority(0), &priority(2), &["b"])),
        (
            &none,
            column(
                &json!({ "kind": "noSection" }),
                &json!({ "kind": "evening" }),
                &[],
            ),
        ),
        (&none, e(&json!({ "event": "pin" }))),
        (&none, e(&json!({ "event": "priority", "priority": 3 }))),
        (&none, e(&json!({ "event": "duplicate" }))),
        (&none, e(&json!({ "event": "kind", "kind": "note" }))),
        (
            &none,
            edit(&json!({ "edit": "start", "date": "2026-12-20" })),
        ),
        (
            &none,
            edit(&json!({ "edit": "quick", "date": "2026-12-16", "evening": true })),
        ),
        (
            &none,
            edit(&json!({ "edit": "time", "which": "start", "time": "09:00" })),
        ),
        (&none, edit(&json!({ "edit": "length", "minutes": 30 }))),
        (
            &none,
            edit(&json!({ "edit": "deadline", "date": "2026-12-20" })),
        ),
        (&none, edit(&json!({ "edit": "someday" }))),
        (&daily, edit(&json!({ "edit": "noStart" }))),
        (&daily, edit(&json!({ "edit": "clear" }))),
        (
            &daily,
            edit(&json!({ "edit": "reminder", "which": "start", "minutes": 60, "on": true })),
        ),
        (&daily, e(&json!({ "event": "toRoutine", "id": "a" }))),
        (&none, e(&json!({ "event": "unnest", "ids": ["a1"] }))),
    ];
    // What a task without the field is read as.
    let read = |w: &World, id: &str| {
        let mut f = w.fields(id).as_object().unwrap().clone();
        for (key, empty) in [
            ("kind", json!("task")),
            ("body", json!("")),
            ("priority", json!(0)),
            ("someday", json!(false)),
            ("evening", json!(false)),
            ("cancelled", json!(false)),
            ("reminders", json!([])),
            ("deadlineReminders", json!([])),
            ("tags", json!([])),
        ] {
            assert_ne!(f.get(key), Some(&Value::Null), "{key}");
            f.entry(key).or_insert(empty);
        }
        f.retain(|_, v| !v.is_null());
        f
    };
    for (more, e) in cases {
        let said = format!("{e:?} on {more}");
        let mut w = world(
            &[
                list("l1"),
                list("l2"),
                section("s1", "l1"),
                bare("a", more),
                bare("b", more),
                bare("a1", &json!({ "parent": "a" })),
            ],
            &json!(15),
        );
        let before = ["a", "b", "a1"].map(|id| read(&w, id));
        let u = undoable(&w.batch(e));
        done_well(&undo(&mut w, &u));
        // (Moved back, each is there under a new id.)
        let after = ["a", "b", "a1"].map(|id| {
            let live = w.records.iter().find(|(_, r)| {
                let f = r.payload.as_ref().and_then(|p| p.get("fields"));
                r.space_id == "l1"
                    && f.is_some_and(|f| f["title"] == json!(id) && !f["deletedAt"].is_string())
            });
            read(&w, live.unwrap_or_else(|| panic!("{id} is gone: {said}")).0)
        });
        for (before, after) in before.iter().zip(&after) {
            for key in [
                "title",
                "kind",
                "body",
                "priority",
                "someday",
                "evening",
                "cancelled",
                "reminders",
                "deadlineReminders",
                "tags",
                "start",
                "deadline",
                "repeat",
                "completedAt",
                "section",
                "pinnedAt",
            ] {
                assert_eq!(after.get(key), before.get(key), "{key}: {said}");
            }
        }
    }

    // On what a list's page and Today show.
    let mut w = world(
        &[
            list("l1"),
            bare("a", &json!({ "order": "a0", "priority": 2, "start": day })),
            bare("b", &json!({ "order": "a1" })),
            bare("c", &json!({ "order": "a2", "deadline": past })),
        ],
        &json!(15),
    );
    for sort in ["priority", "due"] {
        let u = undoable(&drop_sorted(&mut w, "b", sort, Place::Start));
        done_well(&undo(&mut w, &u));
        assert_eq!(field(&w, "b", "start"), Value::Null);
        assert_eq!(field(&w, "b", "priority"), json!(0));
    }
    let u = undoable(&w.batch(e(&json!({ "event": "reschedule", "to": "tomorrow" }))));
    done_well(&undo(&mut w, &u));
    assert_eq!(field(&w, "c", "deadline"), past);
}

// @feature:tasks.selection
#[test]
fn a_change_other_devices_could_not_read_changes_none_of_the_tasks() {
    let mut w = world(
        &[
            list("l1"),
            item("a", "l1", &json!({})),
            item(
                "b",
                "l1",
                &json!({ "start": { "date": "2026-12-10", "time": "09:00" } }),
            ),
        ],
        &json!("unset"),
    );
    let before = w.records.clone();
    let date = |date: Value| BatchEvent::Date {
        now: NOON,
        ids: vec!["a".into(), "b".into()],
        start: Some(json!({ "date": date, "time": null })),
    };
    let notes = w.batch(date(json!(20)));
    let (undo, error) = ended(&notes);
    assert_eq!(undo, None);
    // The same refusal as a single write's.
    assert!(error.unwrap().contains("parsePayload"));
    assert!(!notes.contains(&SyncOp::PushSoon), "{notes:?}");
    assert_eq!(w.records, before);
    done_well(&w.batch(date(json!("2026-12-20"))));
}

#[test]
fn a_task_this_app_cannot_read_stops_neither_the_others_nor_their_undo() {
    // As a newer app might say them.
    let world = || {
        let mut w = world(
            &[
                list("l1"),
                item("a", "l1", &json!({ "priority": 9, "start": "soon" })),
                item("b", "l1", &json!({})),
            ],
            &json!("unset"),
        );
        w.unread = vec!["a"];
        w
    };
    let ids = || vec!["a".to_owned(), "b".to_owned()];
    for e in [
        BatchEvent::Date {
            now: NOON,
            ids: ids(),
            start: Some(json!({ "date": "2026-12-20", "time": null })),
        },
        BatchEvent::Priority {
            now: NOON,
            ids: ids(),
            priority: 1,
        },
    ] {
        let mut w = world();
        let (a, b) = (w.fields("a"), w.fields("b"));
        let notes = w.batch(e);
        done_well(&notes);
        assert!(w.fields("a") != a && w.fields("b") != b);
        let notes = undo(&mut w, &undoable(&notes));
        done_well(&notes);
        assert_eq!(w.fields("a")["priority"], a["priority"]);
        assert_eq!(w.fields("a")["start"], a["start"]);
        assert!(w.fields("b")["start"].is_null());
    }
}
