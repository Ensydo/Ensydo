//! The guide for someone new (`features::guide`, VGdZPQAR) on a core whose engine a [`World`]
//! answers like a store: kept on this device while it runs, its end synced as
//! `started.done.guide`; Undo of Skip and Start again take the end back.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::guide::{Beat, Ended, Event as GuideEvent, KEY, State, Step};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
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

    /// Sends a guide event made at the world's time; the state now, and how the guide just ended.
    fn guide(&mut self, make: impl FnOnce(i64) -> GuideEvent) -> (Option<State>, Option<Ended>) {
        self.notes.clear();
        self.event(Event::Guide(make(self.now)));
        self.settle();
        let notes = std::mem::take(&mut self.notes);
        let Some(SyncOp::Done {
            call: Call::Guide { state, ended },
            error: None,
        }) = notes.last()
        else {
            panic!("no guide answer: {notes:?}")
        };
        (state.clone(), ended.clone())
    }

    fn step(&mut self, step: Step) -> (Option<State>, Option<Ended>) {
        self.guide(|now| GuideEvent::Step { now, step })
    }

    fn update(&mut self, changes: &Value) {
        self.event(Event::Settings(
            ensydo_core::features::settings::Event::Update {
                now: self.now,
                changes: changes.as_object().cloned().unwrap(),
            },
        ));
        self.settle();
    }

    fn kept(&self) -> Option<State> {
        State::parse(self.meta.get(KEY).map(String::as_str))
    }

    fn fields(&self) -> Value {
        let id = record_ids::settings(derive_id_key(&MASTER).unwrap().as_slice()).unwrap();
        self.records
            .get(&id)
            .and_then(|r| r.payload.as_ref())
            .map_or(Value::Null, |p| p["fields"].clone())
    }
}

fn beat(state: Option<State>) -> Beat {
    state.unwrap().beat
}

fn ok(beat: Beat) -> Step {
    Step::Ok { beat }
}

#[test]
fn it_runs_on_this_device_and_its_end_is_synced_and_opens_get_started() {
    let mut w = World::new("u1", NOON);
    w.update(
        &json!({"started": {"done": {}, "skipped": {}, "hidden": "2026-12-01T00:00:00.000Z"}}),
    );
    assert_eq!(w.guide(|now| GuideEvent::Load { now }), (None, None));
    assert_eq!(beat(w.guide(|now| GuideEvent::Begin { now }).0), Beat::Add);
    let id = || "t1".to_owned();
    assert_eq!(beat(w.step(Step::Added { id: id() }).0), Beat::Open);
    assert_eq!(beat(w.step(Step::Opened { id: id() }).0), Beat::When);
    // Kept: the next start goes on from there, and Begin doesn't start it over.
    assert_eq!(beat(w.guide(|now| GuideEvent::Load { now }).0), Beat::When);
    assert_eq!(beat(w.guide(|now| GuideEvent::Begin { now }).0), Beat::When);
    w.step(ok(Beat::When));
    w.step(ok(Beat::More));
    assert_eq!(beat(w.step(Step::Completed { id: id() }).0), Beat::Routines);
    assert!(w.fields()["started"]["done"]["guide"].is_null());

    let (state, ended) = w.step(Step::Went);
    assert_eq!(state, None);
    assert!(ended.is_some_and(|e| e.away && !e.skipped));
    assert!(w.fields()["started"]["done"]["guide"].is_string());
    assert!(w.fields()["started"]["hidden"].is_null());
    assert_eq!(w.kept(), None);
    assert_eq!(w.guide(|now| GuideEvent::Begin { now }).0, None, "once");
}

#[test]
fn undo_of_skip_goes_on_where_it_was_and_puts_the_checklist_back() {
    let mut w = World::new("u1", NOON);
    let hidden = "2026-12-01T00:00:00.000Z";
    w.update(&json!({"started": {"done": {}, "skipped": {}, "hidden": hidden}}));
    w.guide(|now| GuideEvent::Begin { now });
    w.step(Step::Added { id: "t1".into() });
    let ended = w.step(Step::Skip).1.unwrap();
    assert!(ended.skipped && !ended.away);
    assert!(w.fields()["started"]["done"]["guide"].is_string());

    let (state, _) = w.guide(|now| GuideEvent::Resume {
        now,
        undo: ended.undo,
    });
    let state = state.unwrap();
    assert_eq!(
        (state.beat, state.task_id.as_deref()),
        (Beat::Open, Some("t1"))
    );
    assert!(w.fields()["started"]["done"]["guide"].is_null());
    assert_eq!(w.fields()["started"]["hidden"], json!(hidden));
    assert_eq!(w.kept(), Some(state));
}

#[test]
fn started_again_it_begins_with_a_task_and_its_end_leaves_the_checklist_hidden() {
    let mut w = World::new("u1", NOON);
    let hidden = "2026-12-02T00:00:00.000Z";
    w.update(&json!({
        "started": {"done": {"guide": hidden, "task": hidden}, "skipped": {}, "hidden": hidden},
        "tipsSeen": {"swipe": hidden, "offer-board": hidden},
    }));
    let (state, _) = w.guide(|now| GuideEvent::Restart { now });
    assert_eq!(state, Some(State::first(true)));
    assert!(w.fields()["started"]["done"]["guide"].is_null());
    assert_eq!(w.fields()["started"]["done"]["task"], json!(hidden));
    assert_eq!(w.fields()["tipsSeen"], json!({"swipe": hidden}));
    // An account with tasks: that's what it's for.
    assert_eq!(beat(w.step(Step::Elsewhere).0), Beat::Add);
    w.step(Step::Skip);
    assert_eq!(w.fields()["started"]["hidden"], json!(hidden));
}

#[test]
fn ended_on_another_device_it_goes_here_and_one_from_elsewhere_doesnt_end_it_there() {
    let mut w = World::new("u1", NOON);
    w.guide(|now| GuideEvent::Begin { now });
    assert_eq!(w.step(Step::Elsewhere), (None, None));
    assert_eq!(w.fields(), Value::Null, "not over for the account");

    w.guide(|now| GuideEvent::Begin { now });
    w.update(&json!({"started": {"done": {"guide": "2026-12-01T00:00:00.000Z"}, "skipped": {}, "hidden": null}}));
    assert_eq!(w.guide(|now| GuideEvent::Load { now }), (None, None));
    assert_eq!(w.kept(), None);
}

#[test]
fn a_note_added_isnt_the_task_it_asks_for() {
    let mut w = World::new("u1", NOON);
    w.guide(|now| GuideEvent::Begin { now });
    let payload = json!({ "type": "item", "schema": 4, "t": "00000000100aadev1", "fields": { "kind": "note", "title": "A" } });
    let note = LocalRecord {
        id: "n1".into(),
        space_id: "u1".into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    };
    w.records.insert("n1".into(), note);
    assert_eq!(beat(w.step(Step::Added { id: "n1".into() }).0), Beat::Add);
    assert_eq!(beat(w.step(Step::Added { id: "t1".into() }).0), Beat::Open);
}
