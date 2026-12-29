//! One-time tips (`features::tips`, VGdZPQAR) on a core whose engine a [`World`] answers like a
//! store: not on the first start, due after the slow way's uses, once a start and once a day;
//! Got it is seen in the synced `tipsSeen`, a bubble put away is snoozed twice, Show all tips
//! again starts over.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::features::tips::{Event as TipsEvent, GAP_MS};
use ensydo_core::screens::{Event as ScreensEvent, Language};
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
        w.start_screens(me);
        w.notes.clear();
        w
    }

    /// Starts the screens: every record is read (again).
    fn start_screens(&mut self, me: &str) {
        self.event(Event::Screens(ScreensEvent::Start {
            now: self.now,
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

    /// Sends a tips event made at the world's time; what the core answered: the tips due and
    /// whether one may show.
    fn tips(&mut self, make: impl FnOnce(i64) -> TipsEvent) -> (Vec<String>, bool) {
        self.notes.clear();
        self.event(Event::Tips(make(self.now)));
        self.settle();
        let notes = std::mem::take(&mut self.notes);
        let Some(SyncOp::Done {
            call: Call::Tips { due, allowed, .. },
            error: None,
        }) = notes.last()
        else {
            panic!("no tips answer: {notes:?}")
        };
        (due.clone(), *allowed)
    }

    fn fields(&self) -> Value {
        let id = record_ids::settings(derive_id_key(&MASTER).unwrap().as_slice()).unwrap();
        self.records
            .get(&id)
            .and_then(|r| r.payload.as_ref())
            .map_or(Value::Null, |p| p["fields"].clone())
    }

    fn slow(&mut self, id: &str, times: usize) -> (Vec<String>, bool) {
        let mut last = (Vec::new(), false);
        for _ in 0..times {
            last = self.tips(|now| TipsEvent::Slow { now, id: id.into() });
        }
        last
    }
}

#[test]
fn a_tip_is_due_after_three_slow_uses_from_the_second_start_and_got_it_is_synced() {
    let mut w = World::new("u1", NOON);
    let (due, allowed) = w.tips(|now| TipsEvent::Start { now });
    assert!(due.is_empty());
    assert!(!allowed, "not on the first start");
    assert_eq!(w.slow("swipe", 2), (vec![], false));
    assert_eq!(w.slow("swipe", 1).0, vec!["swipe".to_owned()]);
    // Unknown ids count nothing.
    assert!(w.slow("pick-several", 5).0 == vec!["swipe".to_owned()]);

    // The next start: allowed.
    let (due, allowed) = w.tips(|now| TipsEvent::Start { now });
    assert_eq!((due, allowed), (vec!["swipe".to_owned()], true));
    // Shown: not due again in this start, and no other bubble today.
    let (due, allowed) = w.tips(|now| TipsEvent::Shown {
        now,
        id: "swipe".into(),
    });
    assert_eq!((due, allowed), (vec![], false));
    w.now += GAP_MS;
    assert!(w.tips(|now| TipsEvent::Start { now }).1);

    // Got it: seen in the synced settings, never due again.
    let notes_before = w.fields();
    assert_eq!(notes_before, Value::Null);
    let (due, _) = w.tips(|now| TipsEvent::Learned {
        now,
        id: "swipe".into(),
    });
    assert!(due.is_empty());
    assert!(w.fields()["tipsSeen"]["swipe"].is_string());
    assert!(w.slow("swipe", 5).0.is_empty());
}

#[test]
fn a_bubble_put_away_comes_again_twice_then_counts_as_seen() {
    let mut w = World::new("u1", NOON);
    w.tips(|now| TipsEvent::Start { now });
    w.tips(|now| TipsEvent::Start { now });
    assert_eq!(w.slow("add-drag", 3).0, vec!["add-drag".to_owned()]);
    for _ in 0..2 {
        w.tips(|now| TipsEvent::Hidden {
            now,
            id: "add-drag".into(),
        });
        assert_eq!(w.fields(), Value::Null, "snoozed, not seen");
    }
    w.tips(|now| TipsEvent::Hidden {
        now,
        id: "add-drag".into(),
    });
    assert!(w.fields()["tipsSeen"]["add-drag"].is_string());
}

#[test]
fn show_all_tips_again_clears_seen_and_counts_and_turns_tips_on() {
    let mut w = World::new("u1", NOON);
    w.tips(|now| TipsEvent::Start { now });
    w.tips(|now| TipsEvent::Start { now });
    w.slow("swipe", 3);
    w.tips(|now| TipsEvent::Learned {
        now,
        id: "quick-add".into(),
    });
    w.event(Event::Settings(
        ensydo_core::features::settings::Event::Update {
            now: w.now,
            changes: json!({"tips": false}).as_object().cloned().unwrap(),
        },
    ));
    w.settle();
    assert!(!w.tips(|now| TipsEvent::Start { now }).1, "tips off");

    let (due, allowed) = w.tips(|now| TipsEvent::Reset { now });
    assert_eq!((due, allowed), (vec![], true));
    assert_eq!(w.fields()["tipsSeen"], json!({}));
    assert_eq!(w.fields()["tips"], json!(true));
    assert!(w.slow("swipe", 2).0.is_empty(), "the counts start over");
}

#[test]
fn the_switch_and_a_tip_seen_elsewhere_are_answered_again_from_the_settings() {
    let mut w = World::new("u1", NOON);
    w.tips(|now| TipsEvent::Start { now });
    w.tips(|now| TipsEvent::Start { now });
    w.slow("swipe", 3);
    assert_eq!(
        w.slow("add-drag", 3),
        (vec!["add-drag".to_owned(), "swipe".to_owned()], true)
    );
    let update = |w: &mut World, changes: Value| {
        w.event(Event::Settings(
            ensydo_core::features::settings::Event::Update {
                now: w.now,
                changes: changes.as_object().cloned().unwrap(),
            },
        ));
        w.settle();
    };
    // The Tips switch writes the settings record, not a tips event.
    update(&mut w, json!({"tips": false}));
    assert!(!w.tips(|now| TipsEvent::Settings { now }).1, "off at once");
    update(&mut w, json!({"tips": true}));
    assert!(w.tips(|now| TipsEvent::Settings { now }).1);

    // Seen on another device (as a sync pull writes it): not due here either, and a tip learned
    // here keeps it.
    update(
        &mut w,
        json!({"tipsSeen": {"swipe": "2026-12-01T00:00:00.000Z"}}),
    );
    let (due, _) = w.tips(|now| TipsEvent::Settings { now });
    assert_eq!(due, vec!["add-drag".to_owned()]);
    w.tips(|now| TipsEvent::Learned {
        now,
        id: "add-drag".into(),
    });
    let seen = w.fields()["tipsSeen"].clone();
    assert_eq!(seen["swipe"], json!("2026-12-01T00:00:00.000Z"));
    assert!(seen["add-drag"].is_string());
}

/// What `id` started on `task` answers, and whether a bubble may show after it.
fn explain(w: &mut World, id: &str, task: &str) -> Option<String> {
    w.notes.clear();
    w.event(Event::Tips(TipsEvent::Explain {
        now: w.now,
        id: id.into(),
        task: task.into(),
    }));
    w.settle();
    match w.notes.last() {
        Some(SyncOp::Done {
            call: Call::Tips { explain, .. },
            error: None,
        }) => explain.clone(),
        other => panic!("no tips answer: {other:?}"),
    }
}

/// A world with these tasks in list `l1`.
fn with_tasks(tasks: &[(&str, Value)]) -> World {
    let mut w = World::new("u1", NOON);
    for (id, fields) in tasks {
        let record = LocalRecord {
            id: (*id).into(),
            space_id: "u1".into(),
            key_id: "master".into(),
            payload: json!({ "type": "item", "schema": 4, "t": "00000000100aadev1",
                             "fields": fields })
            .as_object()
            .cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        w.records.insert((*id).into(), record);
    }
    w.start_screens("u1");
    w
}

#[test]
fn the_first_checklist_and_subtask_are_explained_even_on_the_first_start() {
    let mut w = World::new("u1", NOON);
    w.tips(|now| TipsEvent::Start { now });
    let checklist = Some("explain-checklist".to_owned());
    assert_eq!(explain(&mut w, "explain-checklist", "t1"), checklist);
    assert_eq!(explain(&mut w, "swipe", "t1"), None, "not one of them");
    // It counts for the daily gap of the others, not for the other explanation.
    w.tips(|now| TipsEvent::Start { now });
    assert!(!w.tips(|now| TipsEvent::Settings { now }).1);
    assert!(explain(&mut w, "explain-subtask", "t1").is_some());

    // Put away: not again in this start, and seen after the last snooze.
    let hide = |now| TipsEvent::Hidden {
        now,
        id: "explain-checklist".into(),
    };
    w.tips(hide);
    assert_eq!(explain(&mut w, "explain-checklist", "t1"), None);
    assert_eq!(w.fields(), Value::Null, "snoozed, not seen");
    w.tips(hide);
    w.tips(hide);
    assert!(w.fields()["tipsSeen"]["explain-checklist"].is_string());

    // Got it: never again.
    w.tips(|now| TipsEvent::Learned {
        now,
        id: "explain-subtask".into(),
    });
    assert_eq!(explain(&mut w, "explain-subtask", "t1"), None);
}

#[test]
fn someone_who_used_checklists_or_subtasks_before_gets_no_explanation() {
    let task = |more: Value| {
        let mut f = json!({ "kind": "task", "title": "t", "order": "a0" });
        f.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        f
    };
    // The checklist just started is on the task itself: that's the first one.
    let mut w = with_tasks(&[("t1", task(json!({ "checklistMode": true })))]);
    assert!(explain(&mut w, "explain-checklist", "t1").is_some());
    assert_eq!(explain(&mut w, "explain-checklist", "t2"), None);
    assert!(w.fields()["tipsSeen"]["explain-checklist"].is_string());

    let mut w = with_tasks(&[
        ("t1", task(json!({}))),
        ("t2", task(json!({ "parent": "t1" }))),
    ]);
    assert_eq!(explain(&mut w, "explain-subtask", "t3"), None);
    assert!(w.fields()["tipsSeen"]["explain-subtask"].is_string());
}
