//! Bulk actions (`features::batch`, wACw0oRv) on a core whose engine a [`World`] answers like a
//! store: Done completes the open tasks (a repeating one moves on and leaves a completed copy),
//! Delete trashes each with its subtasks, Date sets the start keeping each task's own time.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::batch::Event as BatchEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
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
                inbox_name: "Inbox".into(),
                language: serde_json::from_value::<Language>(language["language"].clone()).unwrap(),
                week_starts_on: None,
                email: None,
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
            StorageOp::All => records(&|_| true),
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
    assert!(
        notes.contains(&SyncOp::Done {
            call: Call::Batch {
                ids: vec!["a".into(), "a1".into()]
            },
            error: None
        }),
        "{notes:?}"
    );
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
                call: Call::Batch { ids },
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
