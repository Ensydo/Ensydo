//! The user's synced settings from a native Settings screen (`features::settings`, FBi7xRUQ) on
//! a core whose engine a [`World`] answers like a store: the first change makes the settings
//! record, a later one merges into it, and the Settings screen shows both.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::settings::Event as SettingsEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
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
    /// A core with no records and no settings record, the engine open as `me` and the screens
    /// started.
    fn new(me: &str, now: i64) -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records: BTreeMap::new(),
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
        w.event(Event::Screens(ScreensEvent::Start {
            now,
            zone: "Europe/Berlin".into(),
            me: Some(me.into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
        }));
        w.settle();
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

    /// Answers what's asked, the first asked first.
    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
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

    /// Writes `changes`; the core's notes.
    fn settings(&mut self, changes: &Value) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Settings(SettingsEvent::Update {
            now: self.now,
            changes: changes.as_object().cloned().unwrap(),
        }));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    fn screen(&self, key: &ScreenKey) -> Value {
        serde_json::to_value(self.core.screen(key).unwrap()).unwrap()
    }
}

#[test]
fn a_change_makes_the_settings_record_and_the_next_merges_into_it() {
    let mut w = World::new("u1", NOON);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Settings,
    }));
    w.settle();
    let before = w.screen(&ScreenKey::Settings);
    assert_eq!(before["prefs"]["swipeRight"], "complete");
    assert_eq!(before["held"], json!([]));

    let id = record_ids::settings(derive_id_key(&MASTER).unwrap().as_slice()).unwrap();
    let notes = w.settings(&json!({ "swipeRight": "done" }));
    assert_eq!(
        notes,
        vec![
            SyncOp::Done {
                call: Call::Batch {
                    ids: vec![id.clone()],
                    undo: None,
                    undid: None,
                },
                error: None,
            },
            SyncOp::PushSoon,
        ]
    );
    let payload = w.records[&id].payload.clone().unwrap();
    assert_eq!(payload["type"], "settings");
    assert_eq!(payload["fields"], json!({ "swipeRight": "done" }));

    w.settings(&json!({ "accent": null }));
    assert_eq!(
        w.records[&id].payload.as_ref().unwrap()["fields"],
        json!({ "swipeRight": "done", "accent": null })
    );
    let after = w.screen(&ScreenKey::Settings);
    assert_eq!(after["prefs"]["swipeRight"], "done");
    assert_eq!(after["accent"], Value::Null);
    assert_eq!(after["held"], json!(["swipeRight"]));
}

// @feature:tasks.detail-actions
#[test]
fn a_detail_action_switched_on_or_off_keeps_the_others_in_the_rows_order() {
    let mut w = World::new("u1", NOON);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Settings,
    }));
    w.settle();
    let id = record_ids::settings(derive_id_key(&MASTER).unwrap().as_slice()).unwrap();
    let switch = |w: &mut World, action: &str, on: bool| {
        w.event(Event::Settings(SettingsEvent::DetailAction {
            now: NOON,
            id: action.to_owned(),
            on,
        }));
        w.settle();
    };
    // From the fallback (`due`, `checklist`).
    switch(&mut w, "pin", true);
    assert_eq!(
        w.records[&id].payload.as_ref().unwrap()["fields"]["detailActions"],
        json!(["due", "checklist", "pin"])
    );
    switch(&mut w, "due", false);
    switch(&mut w, "priority", true);
    assert_eq!(
        w.records[&id].payload.as_ref().unwrap()["fields"]["detailActions"],
        json!(["priority", "checklist", "pin"])
    );
    let screen = w.screen(&ScreenKey::Settings);
    assert_eq!(
        screen["detailShown"],
        json!(["priority", "checklist", "pin"])
    );
}

// @feature:onboarding.get-started
#[test]
fn steps_changed_right_after_each_other_all_stay() {
    let mut w = World::new("u1", NOON);
    // The store answers none before all are asked for, as with taps in a row.
    w.event(Event::Settings(SettingsEvent::StartSkip {
        now: NOON,
        id: "showcase".into(),
    }));
    w.event(Event::Settings(SettingsEvent::StartDone {
        now: NOON,
        ids: vec!["task".into()],
    }));
    w.event(Event::Settings(SettingsEvent::StartDone {
        now: NOON,
        ids: vec!["import".into()],
    }));
    w.settle();
    let started = w
        .records
        .values()
        .filter_map(|r| r.payload.as_ref())
        .find_map(|p| p["fields"].get("started"))
        .unwrap();
    assert!(started["skipped"].get("showcase").is_some(), "{started}");
    assert!(started["done"].get("task").is_some(), "{started}");
    assert!(started["done"].get("import").is_some(), "{started}");
}
