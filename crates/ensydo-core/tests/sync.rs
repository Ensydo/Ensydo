//! The sync engine in the core (`features::sync`, option (b) of `crates/docs/core-pattern.md`):
//! R4's engine, driven only by events and answers. A [`World`] plays the shell: its store answers
//! the storage requests the way IndexedDB or SQLite would (each in one transaction), its server
//! accepts every push, and a test decides which open requests get answered when.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::collections::BTreeMap;

#[cfg(feature = "screens")]
use ensydo_core::features::add::Event as AddEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent, Waiting as SyncWaiting};
use ensydo_core::{
    Answer, Core, Effect, Event, Input, Request, RequestId, Secrets, ServerOp, Step, StorageOp,
    SyncOp, Waiting, replay_with, run_with,
};
use ensydo_kernel::hlc::Hlc;
use ensydo_kernel::keys;
use ensydo_kernel::merge::{Obj, set_fields};
use ensydo_kernel::random::Random;
use ensydo_kernel::record_crypto::{RecordAddress, encrypt_json};
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::js::Record;
use ensydo_types::protocol::{
    Accepted, PullRequest, PullResponse, PushRequest, PushResponse, SYNC_PROTOCOL, ServerRecord,
};
use ensydo_types::wire::decode_wire;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const USER: &str = "u";
const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
const T0: i64 = 1_765_000_000_000;

fn secrets(seed: [u8; 32]) -> Secrets {
    Secrets {
        seed: Zeroizing::new(seed),
        master_key: Some(Zeroizing::new(MASTER)),
    }
}

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

fn at(id: &str) -> RecordRef {
    RecordRef {
        space_id: USER.into(),
        id: id.into(),
        key_id: "master".into(),
    }
}

/// The shell: a store, a server, the open requests, the notifications and the trace.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    /// The server's records and its last seq.
    server: BTreeMap<String, ServerRecord>,
    seq: u64,
    /// What the next pull brings (then nothing).
    incoming: Vec<ServerRecord>,
    /// The pulls the server got.
    pulls: Vec<PullRequest>,
    /// The status and body the server answers every request with, while set.
    refuse: Option<(u16, Vec<u8>)>,
    /// The spaces a push answers are at their owner's storage limit (`full`).
    full: Vec<String>,
    /// Records the server refuses: 400 to every push with one of them in it.
    bad: Vec<String>,
    /// Spaces a pull lists besides the personal one.
    spaces: Vec<Value>,
    /// Requests with an id, not answered yet, in the order they came.
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    /// What the engine's open told.
    notes_at_open: Vec<SyncOp>,
    trace: Vec<Step>,
    now: i64,
}

impl World {
    fn new(seed: [u8; 32]) -> Self {
        Self::opened(seed, false)
    }

    /// A world whose engine asks `beforeMerge` ([`SyncOp::BeforeMerge`]); [`World::settle`]
    /// answers it `Done`.
    fn with_before_merge() -> Self {
        Self::opened(SEED, true)
    }

    fn opened(seed: [u8; 32], before_merge: bool) -> Self {
        // Moved to keyed ids already: no rekey of the personal space in these tests.
        Self::with_meta(seed, before_merge, [("keyedIds", "2")])
    }

    /// A world whose store holds `meta` as the engine opens.
    fn with_meta<const N: usize>(
        seed: [u8; 32],
        before_merge: bool,
        meta: [(&str, &str); N],
    ) -> Self {
        let mut w = Self {
            core: Core::with_secrets(secrets(seed)),
            records: BTreeMap::new(),
            meta: meta
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect(),
            server: BTreeMap::new(),
            seq: 0,
            incoming: Vec::new(),
            pulls: Vec::new(),
            refuse: None,
            full: Vec::new(),
            bad: Vec::new(),
            spaces: Vec::new(),
            open: Vec::new(),
            notes: Vec::new(),
            notes_at_open: Vec::new(),
            trace: Vec::new(),
            now: T0,
        };
        w.event(SyncEvent::Open {
            now: T0,
            user_id: USER.into(),
            before_merge,
        });
        w.settle();
        assert_eq!(w.done(), [(Call::Open, None)]);
        // `notes_at_open` keeps what the open told besides its end.
        w.notes_at_open = std::mem::take(&mut w.notes);
        w
    }

    fn step(&mut self, input: Input) {
        let step = self.core.step(input);
        let Ok(requests) = &step.output else {
            panic!("refused: {:?}", step.output)
        };
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r.clone()),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, _) => {}
            }
        }
        self.trace.push(step);
    }

    fn event(&mut self, e: SyncEvent) {
        self.step(Input::Event(Event::Sync(e)));
    }

    fn write(&mut self, id: &str, title: &str) {
        self.event(SyncEvent::Write {
            now: self.now,
            record: at(id),
            // A new task needs its order too (`parsePayload`), or the core refuses the write.
            fields: if self.records.contains_key(id) {
                obj(json!({ "title": title }))
            } else {
                obj(json!({ "title": title, "order": "a0" }))
            },
        });
    }

    /// The engine task request `id` belongs to.
    fn task(&self, id: RequestId) -> u32 {
        match self.core.waiting().get(&id) {
            Some(Waiting::Sync(SyncWaiting { task, .. })) => *task,
            other => panic!("not an engine request: {other:?}"),
        }
    }

    /// Answers open request `id` the way the store and server would now.
    fn answer(&mut self, id: RequestId) {
        let at = self.open.iter().position(|r| r.id == Some(id)).unwrap();
        let request = self.open.remove(at);
        let answer = self.carry_out(&request.effect);
        self.step(Input::AnswerAt {
            id,
            now: self.now,
            answer,
        });
    }

    /// Answers the open requests `pick` takes, oldest first, and those they lead to, until
    /// none it takes is left. Returns how many it answered.
    fn answer_while(&mut self, mut pick: impl FnMut(&World, &Request) -> bool) -> usize {
        let mut n = 0;
        while let Some(id) = self.open.iter().find(|r| pick(self, r)).and_then(|r| r.id) {
            self.answer(id);
            n += 1;
        }
        n
    }

    /// Answers everything, until nothing is open.
    fn settle(&mut self) {
        self.answer_while(|_, _| true);
    }

    /// Answers everything but pushes, until only pushes are open.
    fn settle_until_push(&mut self) -> RequestId {
        self.answer_while(|_, r| !is_push(r));
        let pushes: Vec<_> = self.open.iter().filter(|r| is_push(r)).collect();
        assert_eq!(pushes.len(), 1, "one push open: {:?}", self.open);
        pushes[0].id.unwrap()
    }

    /// The `Done` notifications so far.
    fn done(&self) -> Vec<(Call, Option<String>)> {
        self.notes
            .iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call.clone(), error.clone())),
                _ => None,
            })
            .collect()
    }

    fn title(&self, id: &str) -> Option<&str> {
        self.records.get(id)?.payload.as_ref()?["fields"]["title"].as_str()
    }

    fn carry_out(&mut self, effect: &Effect) -> Answer {
        match effect {
            Effect::Storage(op) => self.store(op),
            Effect::Compute(op) => ensydo_core::compute(op.clone()),
            Effect::Server(op) => self.serve(op),
            // The app is ready for the merge.
            Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
            other => panic!("not a request: {other:?}"),
        }
    }

    /// The shell's store: each op in one transaction.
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
            StorageOp::ChildrenOf { .. } => Answer::Records { records: vec![] },
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| !row.unmoved(self.records.get(&row.record.id)))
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
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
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
            StorageOp::Clear => {
                self.records.clear();
                self.meta.clear();
                Answer::Done
            }
            // The sync engine keeps no calendars.
            StorageOp::Calendars => Answer::Calendars { calendars: vec![] },
            StorageOp::PutCalendar { .. }
            | StorageOp::TouchCalendar { .. }
            | StorageOp::RemoveCalendars { .. } => Answer::Done,
        }
    }

    /// The server: every push accepted, a pull brings `incoming` once; or `refuse`'s answer.
    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            headers,
            body,
            ..
        } = op
        else {
            panic!("no file uploads here: {op:?}")
        };
        assert_eq!(*method, Method::Post);
        assert_eq!(
            headers,
            &[
                ("content-type".to_owned(), "application/msgpack".to_owned()),
                ("accept".to_owned(), "application/msgpack".to_owned()),
            ]
        );
        if let Some((status, body)) = self.refuse.clone() {
            return Answer::Response { status, body };
        }
        let ok = |v: &dyn erased::Wire| Answer::Response {
            status: 200,
            body: v.wire(),
        };
        match path.as_str() {
            "/sync/pull" => {
                let request: PullRequest = decode_wire(body).unwrap();
                assert_eq!(request.protocol, Some(SYNC_PROTOCOL));
                self.pulls.push(request);
                ok(&PullResponse {
                    pushed: Vec::new(),
                    // The personal space, as every server lists it.
                    spaces: std::iter::once(
                        json!({"id": USER, "kind": "personal", "role": "owner", "members": 1}),
                    )
                    .chain(self.spaces.iter().cloned())
                    .map(|s| serde_json::from_value(s).unwrap())
                    .collect(),
                    records: std::mem::take(&mut self.incoming),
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
                assert_eq!(request.protocol, Some(SYNC_PROTOCOL));
                if request.records.iter().any(|r| self.bad.contains(&r.id)) {
                    return Answer::Response {
                        status: 400,
                        body: br#"{"error":"invalid push"}"#.to_vec(),
                    };
                }
                let mut accepted = Vec::new();
                for r in &request.records {
                    self.seq += 1;
                    accepted.push(Accepted {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: self.seq,
                    });
                    self.server.insert(
                        r.id.clone(),
                        ServerRecord {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            key_id: r.key_id.clone(),
                            seq: self.seq,
                            ciphertext: r.ciphertext.clone(),
                            trashed: None,
                        },
                    );
                }
                ok(&PushResponse {
                    accepted,
                    conflicts: vec![],
                    purged: vec![],
                    deleted_spaces: vec![],
                    refused: None,
                    full: (!self.full.is_empty()).then(|| self.full.clone()),
                    paused: None,
                })
            }
            other => panic!("not a sync endpoint: {other}"),
        }
    }
}

/// Answers encoded as the server sends them.
mod erased {
    pub trait Wire {
        fn wire(&self) -> Vec<u8>;
    }
    impl<T: serde::Serialize> Wire for T {
        fn wire(&self) -> Vec<u8> {
            ensydo_types::wire::encode_wire(self).unwrap()
        }
    }
}

fn is_push(r: &Request) -> bool {
    matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path == "/sync/push")
}

fn op_of(r: &Request) -> Option<&StorageOp> {
    match &r.effect {
        Effect::Storage(op) => Some(op),
        _ => None,
    }
}

const SYNC_OK: (Call, Option<String>) = (Call::Sync, None);

fn write_ok(id: &str) -> (Call, Option<String>) {
    (Call::Write { id: id.into() }, None)
}

/// A new task without its order (or any write whose payload `parsePayload` refuses) fails and
/// stores nothing: pushed, it would reach every other device as a record none of them can open
/// (found syncing against the real server, IGMn60S7).
#[test]
fn a_write_no_device_could_open_fails_and_stores_nothing() {
    let mut w = World::new(SEED);
    w.event(SyncEvent::Write {
        now: T0,
        record: at("a"),
        fields: obj(json!({ "title": "Quarterly taxes" })),
    });
    w.settle();
    let done = w.done();
    assert_eq!(done.len(), 1, "{done:?}");
    assert_eq!(done[0].0, Call::Write { id: "a".into() });
    assert!(
        done[0]
            .1
            .as_deref()
            .is_some_and(|e| e.contains("parsePayload") && !e.contains("taxes")),
        "{done:?}"
    );
    assert!(w.records.is_empty());
    // With its order it's a task, and a later write may leave the order out.
    w.write("a", "A");
    w.write("a", "B");
    w.settle();
    assert_eq!(w.title("a"), Some("B"));
}

/// `null` sets a field to `null` (un-completing a task), as TS writes it; it doesn't remove the
/// field, which would keep no time and lose to an older edit made elsewhere (IGMn60S7).
#[test]
fn a_null_is_a_value_not_a_removal() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    for completed in [json!("2026-12-15T10:00:00.000Z"), Value::Null] {
        w.event(SyncEvent::Write {
            now: T0,
            record: at("a"),
            fields: obj(json!({ "completedAt": completed })),
        });
        w.settle();
    }
    assert_eq!(w.done().last(), Some(&write_ok("a")));
    let fields = &w.records["a"].payload.as_ref().unwrap()["fields"];
    assert_eq!(fields.get("completedAt"), Some(&Value::Null), "{fields}");
}

/// A write sets fields of any stored record, a list's too (its description, as the web's
/// `updateList` writes it and the native app's list page does), and keeps it a list.
#[test]
fn a_write_sets_a_lists_description() {
    let mut w = World::new(SEED);
    let list = LocalRecord {
        id: "list-1".into(),
        space_id: "list-1".into(),
        key_id: "k1".into(),
        payload: Some(obj(
            json!({ "type": "list", "schema": 4, "t": "00000000100aadev1",
                                  "fields": { "name": "Work", "order": "a0" } }),
        )),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    };
    w.records.insert("list-1".into(), list);
    w.event(SyncEvent::Write {
        now: T0,
        record: RecordRef {
            space_id: "list-1".into(),
            id: "list-1".into(),
            key_id: "k1".into(),
        },
        fields: obj(json!({ "description": "Plan for **the week**" })),
    });
    w.settle();
    assert_eq!(w.done().last(), Some(&write_ok("list-1")));
    let payload = w.records["list-1"].payload.as_ref().unwrap();
    assert_eq!(payload["type"], "list");
    assert_eq!(payload["fields"]["name"], "Work");
    assert_eq!(payload["fields"]["description"], "Plan for **the week**");
}

#[test]
fn a_write_pushes_with_a_sync() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    assert_eq!(w.done(), [write_ok("a")]);
    let a = &w.records["a"];
    assert!(a.dirty && a.rev == 1 && a.seq == 0);
    assert_eq!(w.title("a"), Some("A"));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), SYNC_OK]);
    let a = &w.records["a"];
    assert!(!a.dirty && a.seq == 1, "{a:?}");
    assert_eq!(w.server["a"].seq, 1);
    assert!(w.core.waiting().is_empty());
    // onStatus came through as notifications.
    let statuses: Vec<_> = w
        .notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::Status { status, .. } => Some(status.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(statuses, ["syncing", "idle"]);
}

/// Check 1: two `sync()`s at once both finish. The second waits for the engine's own lock
/// (`gate.rs`), which no answer opens: releasing it wakes the second task in the same call.
#[test]
fn two_syncs_at_once_both_finish() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    let push = w.settle_until_push();
    let first = w.task(push);
    w.event(SyncEvent::Sync { now: T0 });
    // The second one asked nothing: it waits for the first one's lock.
    assert!(w.open.iter().all(|r| w.task(r.id.unwrap()) == first));
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), SYNC_OK, SYNC_OK]);
    assert!(w.core.waiting().is_empty());
    assert!(!w.records["a"].dirty);
}

/// Check 2: a `write` during a sync goes on with its own answers while the sync's push waits,
/// and the sync takes it along once its push is answered.
#[test]
fn a_write_during_a_sync_carries_on_without_the_syncs_answers() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    let push = w.settle_until_push();
    let sync = w.task(push);
    w.write("b", "B");
    w.answer_while(|w, r| w.task(r.id.unwrap()) != sync);
    assert_eq!(w.done(), [write_ok("a"), write_ok("b")]);
    assert_eq!(
        w.open.iter().map(|r| r.id).collect::<Vec<_>>(),
        [Some(push)]
    );
    assert!(w.records["b"].dirty);
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), write_ok("b"), SYNC_OK]);
    // Its next push round found b dirty and took it along.
    assert!(w.server.contains_key("b") && !w.records["b"].dirty);
}

/// Check 3: a write's compare-and-set against a push acknowledged meanwhile. The write read `a`
/// before the acknowledgement set its `seq`; its put conflicts, it reads again and writes over
/// the acknowledged version, so the `seq` isn't lost and the edit stays dirty.
#[test]
fn a_compare_and_set_against_a_push_acknowledged_meanwhile() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    let push = w.settle_until_push();
    let sync = w.task(push);
    w.write("a", "A2");
    // The write reads `a` (rev 1, seq 0) and asks to put rev 2 over it.
    w.answer_while(|w, r| {
        w.task(r.id.unwrap()) != sync && !matches!(op_of(r), Some(StorageOp::PutIfUnchanged { .. }))
    });
    let put = w
        .open
        .iter()
        .find(|r| matches!(op_of(r), Some(StorageOp::PutIfUnchanged { .. })))
        .and_then(|r| r.id)
        .unwrap();
    // The push is acknowledged and stored: seq 1, clean (rev unchanged).
    w.answer(push);
    w.answer_while(|w, r| w.task(r.id.unwrap()) == sync);
    assert_eq!(w.done(), [write_ok("a"), SYNC_OK]);
    let acked = &w.records["a"];
    assert_eq!((acked.rev, acked.seq, acked.dirty), (1, 1, false));
    // Now the write's put: its base moved (seq 0 → 1), so it's refused, read again, redone.
    w.answer(put);
    let conflicts: Vec<_> = w
        .trace
        .iter()
        .rev()
        .find_map(|s| match &s.input {
            Input::AnswerAt {
                answer: Answer::Put { conflicts },
                ..
            } => Some(conflicts.clone()),
            _ => None,
        })
        .unwrap();
    assert_eq!(conflicts, ["a"]);
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), SYNC_OK, write_ok("a")]);
    let a = &w.records["a"];
    assert_eq!((a.rev, a.seq, a.dirty), (2, 1, true), "{a:?}");
    assert_eq!(w.title("a"), Some("A2"));
    assert!(a.synced.is_some(), "the acknowledged merge base is kept");
    // And it goes out with base seq 1.
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    let a = &w.records["a"];
    // (Seq 2 is this device's own record, from the first sync.)
    assert_eq!((a.rev, a.seq, a.dirty), (2, 3, false));
}

#[test]
fn a_compare_and_set_against_a_pending_copy_stored_meanwhile() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.write("a", "A2");
    w.answer_while(|_, r| !matches!(op_of(r), Some(StorageOp::PutIfUnchanged { .. })));
    let put = w.open.first().and_then(|r| r.id).unwrap();
    // Meanwhile a sync keeps a server version it can't read yet as `pending`: rev and seq stay.
    let stamp = Hlc::new("remote0001")
        .unwrap()
        .now(u64::try_from(T0).unwrap());
    let copy = incoming("a", "Theirs", &stamp, 7);
    let a = w.records.get_mut("a").unwrap();
    let (rev, seq) = (a.rev, a.seq);
    a.pending = Some(copy.clone());
    // The write's put is refused, read again and redone, keeping the pending copy.
    w.answer(put);
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), write_ok("a")]);
    let a = &w.records["a"];
    assert_eq!((a.rev, a.seq), (rev + 1, seq));
    assert_eq!(a.pending, Some(copy));
    assert_eq!(w.title("a"), Some("A2"));
}

/// A push notes what it sends with the record (`LocalRecord::sent`), which moves neither `rev` nor
/// `seq`. A line typed at that moment read the record before the note: its put is refused too, or
/// it would write the note away (Zyx6h8Tk).
#[test]
fn a_compare_and_set_against_what_a_push_noted_meanwhile() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    let typed = |was: &str, text: &str| SyncEvent::WriteText {
        now: T0,
        record: at("a"),
        field: "body".into(),
        text: text.into(),
        was: was.into(),
    };
    w.event(typed("", "one"));
    w.settle();
    let is_put = |r: &Request| matches!(op_of(r), Some(StorageOp::PutIfUnchanged { .. }));
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_put(r));
    let note = w.open[0].id.unwrap();
    w.event(typed("one", "one two"));
    w.answer_while(|_, r| !is_put(r));
    let put = w.open.iter().filter_map(|r| r.id).find(|id| *id != note);
    w.answer(note);
    let sent = w.records["a"].sent.clone();
    assert_eq!(sent.len(), 1);
    w.answer(put.unwrap());
    w.settle_until_push();
    let a = &w.records["a"];
    assert_eq!(a.payload.as_ref().unwrap()["fields"]["body"], "one two");
    assert_eq!(a.sent, sent);
}

/// A device's record as the server would hand it over, encrypted with the master key.
fn incoming(id: &str, title: &str, stamp: &str, seq: u64) -> ServerRecord {
    struct Counter(u8);
    impl Random for Counter {
        fn fill(&mut self, dest: &mut [u8]) {
            for b in dest {
                self.0 = self.0.wrapping_add(1);
                *b = self.0;
            }
        }
    }
    let base = obj(json!({"type": "item", "schema": 4, "t": stamp, "fields": {"order": "a0"}}));
    let payload = set_fields(&base, &[("title".into(), Some(json!(title)))], &mut |_| {
        stamp.to_owned()
    })
    .unwrap();
    let address = RecordAddress {
        space_id: USER,
        id,
        key_id: "master",
    };
    ServerRecord {
        space_id: USER.into(),
        id: id.into(),
        key_id: "master".into(),
        seq,
        ciphertext: encrypt_json(&mut Counter(0), &address, &MASTER, &Value::Object(payload))
            .unwrap(),
        trashed: None,
    }
}

/// Check 4: `modify_in_steps` keeps its steps. A pull of 300 records merges in two parts (200,
/// then 100: `MODIFY_PART`), each read and compare-and-set on its own, the second asked only after the first is
/// written; a write goes on between them. A conflict in the second part redoes that part only.
#[test]
fn modify_in_steps_keeps_its_steps() {
    let mut w = World::new(SEED);
    let stamp = Hlc::new("remote0001")
        .unwrap()
        .now(u64::try_from(T0).unwrap());
    w.incoming = (0..300)
        .map(|n| incoming(&format!("r{n:03}"), &format!("R{n}"), &stamp, n + 1))
        .collect();
    w.event(SyncEvent::Sync { now: T0 });
    // Up to the first part's read.
    let is_part =
        |r: &Request| matches!(op_of(r), Some(StorageOp::GetMany { ids }) if ids.len() >= 100);
    w.answer_while(|_, r| !is_part(r));
    let first = w.open.iter().find(|r| is_part(r)).unwrap().clone();
    let Some(StorageOp::GetMany { ids }) = op_of(&first) else {
        panic!("not a read")
    };
    assert_eq!(ids.len(), 200);
    assert_eq!(w.open.len(), 1, "one part at a time");
    w.answer(first.id.unwrap());
    let put = w.open[0].clone();
    let Some(StorageOp::PutIfUnchanged { rows }) = op_of(&put) else {
        panic!("{put:?}")
    };
    assert_eq!(rows.len(), 200);
    // While a write slips in: it has a turn between the parts.
    w.write("mine", "M");
    w.answer(put.id.unwrap());
    assert_eq!(w.records.len(), 200);
    w.answer_while(|_, r| !is_part(r));
    assert_eq!(w.done(), [write_ok("mine")]);
    let second = w.open.iter().find(|r| is_part(r)).unwrap().clone();
    let Some(StorageOp::GetMany { ids }) = op_of(&second) else {
        panic!("not a read")
    };
    assert_eq!(ids.len(), 100);
    assert_eq!(ids[0], "r200");
    w.answer(second.id.unwrap());
    // Something else writes one of the second part's records before its put lands.
    let r220 = LocalRecord {
        id: "r220".into(),
        space_id: USER.into(),
        key_id: "master".into(),
        payload: Some(obj(
            json!({"type": "item", "t": stamp, "fields": {"title": "local"}, "ts": {"title": stamp}}),
        )),
        seq: 0,
        dirty: true,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    };
    w.records.insert("r220".into(), r220);
    let put = w
        .open
        .iter()
        .find(|r| matches!(op_of(r), Some(StorageOp::PutIfUnchanged { .. })))
        .unwrap()
        .clone();
    w.answer(put.id.unwrap());
    // Refused: the first part stays written, the second is read again (100 ids) and redone.
    assert_eq!(w.records.len(), 202, "200 + mine + r220");
    let again = w.open.iter().find(|r| is_part(r)).unwrap();
    let Some(StorageOp::GetMany { ids }) = op_of(again) else {
        panic!("not a read")
    };
    assert_eq!(ids.len(), 100);
    w.settle();
    assert!(w.done().contains(&SYNC_OK), "{:?}", w.done());
    assert_eq!(w.records.len(), 302, "300 + mine + this device's own");
    let r220 = &w.records["r220"];
    assert!(
        r220.seq > 0 && r220.synced.is_some(),
        "merged over the local write: {r220:?}"
    );
    assert_eq!(w.title("r299"), Some("R299"));
}

/// Check 5, the time: every answer carries it, and the engine's clock is the last one's. A
/// write's stamp is taken when its read is answered, so it's that answer's time.
#[test]
fn every_answer_carries_the_time() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.now = T0 + 86_400_000;
    w.settle();
    assert_eq!(w.done(), [write_ok("a")]);
    let later = Hlc::new("x").unwrap().now(u64::try_from(w.now).unwrap());
    let stamped = w.records["a"].payload.as_ref().unwrap()["t"]
        .as_str()
        .unwrap()
        .to_owned();
    // `<wall ms, 9 base-36 digits><counter><device>`: the wall is the answer's time.
    assert_eq!(stamped.get(..9), later.get(..9));
}

/// Check 5, the randomness: a per-core ChaCha20 stream from the shell's seed. The same seed
/// encrypts the same push, another seed another; the seed and the master key reach no request,
/// trace or `Debug`.
#[test]
fn randomness_comes_from_the_seed_and_is_never_traced() {
    let pushed = |seed| {
        let mut w = World::new(seed);
        w.write("a", "A");
        w.settle();
        w.event(SyncEvent::Sync { now: T0 });
        w.settle();
        (w.server["a"].ciphertext.clone(), w)
    };
    let (one, w) = pushed(SEED);
    let (two, _) = pushed(SEED);
    let (other, _) = pushed([0x3c; 32]);
    assert_eq!(one, two);
    assert_ne!(one, other);
    let trace = serde_json::to_string(&w.trace).unwrap();
    let debug = format!("{:?} {:?}", w.core, secrets(SEED));
    for bytes in [SEED, MASTER] {
        let as_json = serde_json::to_string(&bytes.to_vec()).unwrap();
        let inner = as_json.trim_start_matches('[').trim_end_matches(']');
        assert!(!trace.contains(inner), "in the trace");
        // The message doesn't print `debug`: a failure would show the secrets.
        assert!(
            !debug.contains(&format!("{}, {}", bytes[0], bytes[1])),
            "in Debug"
        );
    }
}

/// Check 6: a trace of the spike replays exactly, after a round trip through JSON too, given
/// the secrets; with another seed it goes another way at the first ciphertext.
#[test]
fn a_trace_of_the_spike_replays_exactly() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    let push = w.settle_until_push();
    w.event(SyncEvent::Sync { now: T0 + 5 });
    w.write("b", "B");
    w.now = T0 + 10;
    w.answer(push);
    w.settle();
    assert_eq!(w.done().len(), 4, "{:?}", w.done());
    let trace = w.trace;
    replay_with(secrets(SEED), &trace).unwrap();
    let json = serde_json::to_string(&trace).unwrap();
    let back: Vec<Step> = serde_json::from_str(&json).unwrap();
    replay_with(secrets(SEED), &back).unwrap();
    let inputs = back.iter().map(|s| s.input.clone());
    assert_eq!(run_with(secrets(SEED), inputs), trace);
    // Another seed: another device id, the first random thing the engine makes (`newDeviceId`
    // at open), which it stores.
    let diverged = replay_with(secrets([0x3c; 32]), &trace).unwrap_err();
    let device = trace
        .iter()
        .position(|s| {
            s.output.as_ref().is_ok_and(|out| {
                out.iter().any(|r| {
                    matches!(op_of(r), Some(StorageOp::SetMeta { key, .. }) if key == "deviceId")
                })
            })
        })
        .unwrap();
    assert_eq!(diverged.index, device);
}

#[test]
fn calls_before_open_or_without_secrets_fail_and_say_so() {
    let mut core = Core::new();
    let out = core.update(Event::Sync(SyncEvent::Open {
        now: T0,
        user_id: USER.into(),
        before_merge: false,
    }));
    assert_eq!(
        out,
        [Request {
            id: None,
            effect: Effect::Sync(SyncOp::Done {
                call: Call::Open,
                error: Some("no secrets: Core::with_secrets".into()),
            }),
        }]
    );
    let mut core = Core::with_secrets(secrets(SEED));
    let out = core.update(Event::Sync(SyncEvent::Sync { now: T0 }));
    assert_eq!(
        out,
        [Request {
            id: None,
            effect: Effect::Sync(SyncOp::Done {
                call: Call::Sync,
                error: Some("the engine isn't open".into()),
            }),
        }]
    );
}

/// A wrong kind of answer is refused, and the engine call ends with an error at the core's next
/// call into the sync feature.
#[test]
fn a_wrong_answer_is_refused_and_ends_the_call() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    let id = w.open[0].id.unwrap();
    w.open.clear();
    let refused = w.core.resolve(id, Answer::Done);
    assert_eq!(refused, Err(ensydo_core::CoreError::WrongAnswer { id }));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(
        w.done(),
        [
            (
                Call::Write { id: "a".into() },
                Some("storage: the wrong kind of answer".into())
            ),
            SYNC_OK
        ]
    );
    assert!(!w.records.contains_key("a"));
}

fn is_before_merge(r: &Request) -> bool {
    matches!(r.effect, Effect::Sync(SyncOp::BeforeMerge { .. }))
}

/// The `heldMs` of the open `beforeMerge` requests, oldest first.
fn holds(w: &World) -> Vec<i64> {
    w.open
        .iter()
        .filter_map(|r| match r.effect {
            Effect::Sync(SyncOp::BeforeMerge { held_ms }) => Some(held_ms),
            _ => None,
        })
        .collect()
}

fn stamp() -> String {
    Hlc::new("remote0001")
        .unwrap()
        .now(u64::try_from(T0).unwrap())
}

/// The pull path: what the server brings is opened in the core, merged into the store, and told
/// as `Received`. Without `beforeMerge` at open, nothing is asked before the merge.
#[test]
fn a_pull_brings_records_in_and_tells_what_it_received() {
    let mut w = World::new(SEED);
    let stamp = stamp();
    w.incoming = vec![incoming("a", "A", &stamp, 1), incoming("b", "B", &stamp, 2)];
    w.seq = 2;
    w.event(SyncEvent::Sync { now: T0 });
    let mut asked_before_merge = false;
    w.answer_while(|_, r| {
        asked_before_merge |= is_before_merge(r);
        true
    });
    assert!(!asked_before_merge);
    assert_eq!(w.done(), [SYNC_OK]);
    assert_eq!((w.title("a"), w.title("b")), (Some("A"), Some("B")));
    assert_eq!(w.records["a"].seq, 1);
    assert!(!w.records["a"].dirty);
    let received: Vec<&SyncOp> = w
        .notes
        .iter()
        .filter(|n| matches!(n, SyncOp::Received { .. }))
        .collect();
    assert_eq!(
        received,
        [&SyncOp::Received {
            ids: vec!["a".into(), "b".into()]
        }]
    );
}

/// `beforeMerge` (FexwPUA7): the merge waits for the shell's answer and reads what's stored
/// only after it, so an edit made meanwhile is merged with, not written over.
#[test]
fn the_merge_waits_for_before_merge_and_keeps_an_edit_made_meanwhile() {
    let mut w = World::with_before_merge();
    let stamp = stamp();
    w.incoming = vec![incoming("a", "A", &stamp, 1)];
    w.seq = 1;
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_before_merge(r));
    assert_eq!(holds(&w), [0], "asked once, nothing held yet");
    assert_eq!(w.open.len(), 1, "the merge waits: {:?}", w.open);
    assert!(w.records.is_empty());
    // An edit while the shell holds the merge: it carries on, its answers don't wait.
    w.now = T0 + 1_000;
    w.write("a", "mine");
    w.answer_while(|_, r| !is_before_merge(r));
    assert_eq!(w.done(), [write_ok("a")]);
    assert_eq!(w.title("a"), Some("mine"));
    w.settle();
    assert!(w.done().contains(&SYNC_OK), "{:?}", w.done());
    // The newer local edit wins the title, merged over the server's version (seq 1), and the
    // same sync pushes the result (seq 2).
    assert_eq!(w.title("a"), Some("mine"));
    let a = &w.records["a"];
    assert_eq!((a.seq, a.dirty), (2, false), "{a:?}");
    let pushed = ensydo_kernel::record_crypto::decrypt_json(
        &RecordAddress {
            space_id: USER,
            id: "a",
            key_id: "master",
        },
        &MASTER,
        &w.server["a"].ciphertext,
    )
    .unwrap();
    assert_eq!(pushed["fields"]["title"], "mine");
}

/// Between the steps of a big page's merge the engine asks again, telling how long the merge
/// has waited so far, from the times the answers carried.
#[test]
fn before_merge_between_steps_is_told_how_long_the_merge_waited() {
    let mut w = World::with_before_merge();
    let stamp = stamp();
    w.incoming = (0..300)
        .map(|n| incoming(&format!("r{n:03}"), &format!("R{n}"), &stamp, n + 1))
        .collect();
    w.seq = 300;
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_before_merge(r));
    assert_eq!(holds(&w), [0]);
    let first = w.open[0].id.unwrap();
    w.now = T0 + 200;
    w.answer(first);
    w.answer_while(|_, r| !is_before_merge(r));
    assert_eq!(w.records.len(), 200, "the first step is written");
    assert_eq!(holds(&w), [200]);
    let second = w.open[0].id.unwrap();
    w.now = T0 + 250;
    w.answer(second);
    w.settle();
    assert!(w.done().contains(&SYNC_OK), "{:?}", w.done());
    assert_eq!(w.records.len(), 301, "300 + this device's own");
}

/// A `beforeMerge` that fails fails the sync with its message, as TS's throwing hook does, and
/// nothing of that merge is written.
#[test]
fn a_failing_before_merge_fails_the_sync_and_merges_nothing() {
    let mut w = World::with_before_merge();
    let stamp = stamp();
    w.incoming = vec![incoming("a", "A", &stamp, 1)];
    w.seq = 1;
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_before_merge(r));
    let id = w.open[0].id.unwrap();
    w.open.clear();
    w.step(Input::AnswerAt {
        id,
        now: T0,
        answer: Answer::Failed {
            message: "page closing".into(),
        },
    });
    w.settle();
    assert_eq!(w.done(), [(Call::Sync, Some("page closing".into()))]);
    assert!(w.records.is_empty());
    assert!(w.notes.contains(&SyncOp::Status {
        status: "error".into(),
        error: Some("page closing".into()),
        code: None,
    }));
    // The next sync brings the record again (the cursor didn't move) and merges it.
    w.incoming = vec![incoming("a", "A", &stamp, 1)];
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done().last(), Some(&SYNC_OK));
    assert_eq!(w.title("a"), Some("A"));
}

/// Failing between steps: the steps before stay written, no later one runs, the sync fails.
#[test]
fn a_failing_before_merge_between_steps_keeps_the_steps_before() {
    let mut w = World::with_before_merge();
    let stamp = stamp();
    w.incoming = (0..300)
        .map(|n| incoming(&format!("r{n:03}"), &format!("R{n}"), &stamp, n + 1))
        .collect();
    w.seq = 300;
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_before_merge(r));
    let first = w.open[0].id.unwrap();
    w.answer(first);
    w.answer_while(|_, r| !is_before_merge(r));
    let second = w.open.remove(0).id.unwrap();
    w.step(Input::AnswerAt {
        id: second,
        now: T0,
        answer: Answer::Failed {
            message: "busy".into(),
        },
    });
    w.settle();
    assert_eq!(w.done(), [(Call::Sync, Some("busy".into()))]);
    assert_eq!(w.records.len(), 200);
}

/// The pull path's trace, `beforeMerge` included, replays exactly.
#[test]
fn a_trace_of_a_pull_with_before_merge_replays_exactly() {
    let mut w = World::with_before_merge();
    let stamp = stamp();
    w.incoming = vec![incoming("a", "A", &stamp, 1), incoming("b", "B", &stamp, 2)];
    w.seq = 2;
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !is_before_merge(r));
    w.write("c", "C");
    w.now = T0 + 40;
    w.settle();
    assert!(w.done().contains(&SYNC_OK));
    assert_eq!(replay_with(secrets(SEED), &w.trace), Ok(()));
    let json = serde_json::to_string(&w.trace).unwrap();
    let back: Vec<Step> = serde_json::from_str(&json).unwrap();
    assert_eq!(replay_with(secrets(SEED), &back), Ok(()));
}

/// The first open request that is a pull.
fn open_pull(w: &World) -> RequestId {
    w.open
        .iter()
        .find(|r| matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path == "/sync/pull"))
        .and_then(|r| r.id)
        .unwrap()
}

/// `transport.ts` in the core: a pull is `fetchTransport`'s request, the cursors and epoch the
/// engine has in its body, and the shell only sends it.
#[test]
fn a_pull_is_an_http_request_with_the_cursors_and_epoch() {
    let mut w = World::new(SEED);
    w.incoming = vec![incoming("a", "A", &stamp(), 1)];
    w.seq = 1;
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done(), [SYNC_OK, SYNC_OK]);
    let [first, second] = w.pulls.as_slice() else {
        panic!("{:?}", w.pulls)
    };
    assert_eq!(
        (first.cursors.0.as_slice(), first.epoch.as_deref()),
        (&[][..], None)
    );
    assert_eq!(
        (second.cursors.0.as_slice(), second.epoch.as_deref()),
        (&[(USER.to_owned(), 1)][..], Some("e1"))
    );
}

/// A refusal's status and the server's `error` reach the call, as `HttpError`'s message.
#[test]
fn the_servers_error_code_reaches_the_call() {
    let mut w = World::new(SEED);
    w.refuse = Some((413, br#"{"error":"storage_full"}"#.to_vec()));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(
        w.done(),
        [(Call::Sync, Some("HTTP 413 storage_full".into()))]
    );
    // The status names the code too, for the shells' limit notice (`syncLimitNotice(err.code)`).
    assert!(w.notes.contains(&SyncOp::Status {
        status: "error".into(),
        error: Some("HTTP 413 storage_full".into()),
        code: Some("storage_full".into()),
    }));
    // No JSON body: the status alone, and no code.
    w.notes.clear();
    w.refuse = Some((502, b"<html>Bad gateway</html>".to_vec()));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(
        w.done().last(),
        Some(&(Call::Sync, Some("HTTP 502".into())))
    );
    assert!(w.notes.contains(&SyncOp::Status {
        status: "error".into(),
        error: Some("HTTP 502".into()),
        code: None,
    }));
}

/// A server that no longer syncs with this version (HTTP 426 `update`): the status says so, as
/// a code, and its JSON leaves the code out when there's none.
#[test]
fn an_old_version_is_named_in_the_status() {
    let mut w = World::new(SEED);
    w.refuse = Some((426, br#"{"error":"update"}"#.to_vec()));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    let status = w
        .notes
        .iter()
        .find(|n| matches!(n, SyncOp::Status { status, .. } if status == "error"))
        .expect("an error status");
    assert_eq!(
        serde_json::to_value(status).unwrap(),
        serde_json::json!({ "op": "status", "status": "error", "error": "HTTP 426 update", "code": "update" })
    );
    let idle = SyncOp::Status {
        status: "idle".into(),
        error: None,
        code: None,
    };
    assert_eq!(
        serde_json::to_value(&idle).unwrap(),
        serde_json::json!({ "op": "status", "status": "idle", "error": null })
    );
}

/// No answer at all (offline): the sync fails with the shell's message, and the next one goes
/// on as usual.
#[test]
fn no_answer_from_the_server_fails_the_sync_and_the_next_goes_on() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !matches!(r.effect, Effect::Server(_)));
    let pull = open_pull(&w);
    w.open.retain(|r| r.id != Some(pull));
    w.step(Input::AnswerAt {
        id: pull,
        now: T0,
        answer: Answer::Failed {
            message: "Failed to fetch".into(),
        },
    });
    w.settle();
    assert_eq!(
        w.done(),
        [write_ok("a"), (Call::Sync, Some("Failed to fetch".into()))]
    );
    assert!(w.server.is_empty());
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done().last(), Some(&SYNC_OK));
    assert!(w.server.contains_key("a"));
}

/// The request and its answer as a shell gets them: JSON plus the body in the byte buffer.
#[test]
fn the_json_shape_of_a_server_request_and_its_answer() {
    let mut w = World::new(SEED);
    w.event(SyncEvent::Sync { now: T0 });
    w.answer_while(|_, r| !matches!(r.effect, Effect::Server(_)));
    let pull = open_pull(&w);
    let request = w.open.iter().find(|r| r.id == Some(pull)).unwrap();
    let (json, bytes) = ensydo_types::parts::to_parts(request).unwrap();
    let json: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(
        json,
        json!({ "id": pull, "effect": { "effect": "server", "op": "fetch", "method": "POST",
            "path": "/sync/pull",
            "headers": [["content-type", "application/msgpack"], ["accept", "application/msgpack"]],
            "body": { "$bytes": [0, bytes.len()] } } })
    );
    let body: PullRequest = decode_wire(&bytes).unwrap();
    assert_eq!(body.protocol, Some(SYNC_PROTOCOL));
    let answer: Answer = ensydo_types::parts::from_parts(
        r#"{"answer":"response","status":200,"body":{"$bytes":[1,2]}}"#,
        &[9, 8, 7],
    )
    .unwrap();
    assert_eq!(
        answer,
        Answer::Response {
            status: 200,
            body: vec![8, 7]
        }
    );
}

/// A write without a `keyId` takes its list's current key (a rotated key takes over on the next
/// edit), else the key the record is stored under, as the web's `keyIdFor` and `updateFieldsMany`
/// pick it: a shell never picks keys (YAFjltcK: the Android app wrote the Inbox's tasks under the
/// personal key, and none of them were pushed).
#[test]
fn a_write_without_a_key_takes_the_lists_key_else_the_stored_one() {
    let mut w = World::new(SEED);
    let keyless = |id: &str, space: &str| RecordRef {
        space_id: space.into(),
        id: id.into(),
        key_id: String::new(),
    };
    let task = |title: &str, order: &str| obj(json!({ "title": title, "order": order }));

    // The personal space has no list key: an edit keeps the stored key.
    w.event(SyncEvent::Write {
        now: T0,
        record: RecordRef {
            key_id: "k1".into(),
            ..at("a")
        },
        fields: task("A", "a0"),
    });
    w.settle();
    w.event(SyncEvent::Write {
        now: T0,
        record: keyless("a", USER),
        fields: obj(json!({ "completedAt": "2026-12-15T10:00:00.000Z" })),
    });
    w.settle();
    assert_eq!(w.done(), [write_ok("a"), write_ok("a")]);
    assert_eq!(w.records["a"].key_id, "k1");

    // A list this device holds no key for: the write fails, as `keyIdFor` throws.
    w.event(SyncEvent::Write {
        now: T0,
        record: keyless("b", "list-1"),
        fields: task("B", "a1"),
    });
    w.settle();
    let last = w.done().last().cloned().unwrap();
    assert_eq!(last.0, Call::Write { id: "b".into() });
    assert!(last.1.is_some_and(|e| e.contains("No key for list")));
    assert!(!w.records.contains_key("b"));

    // With the list's key (version 2, the newest), a new task and an edit both take it.
    let id_key = keys::derive_id_key(&MASTER).unwrap();
    for version in [1, 2] {
        let id = keys::record_ids::key(id_key.as_slice(), "list-1", version).unwrap();
        let key = LocalRecord {
            id: id.clone(),
            space_id: USER.into(),
            key_id: "master".into(),
            payload: Some(obj(json!({ "type": "key", "fields": {} }))),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        w.records.insert(id, key);
    }
    let mut old = w.records["a"].clone();
    old.id = "c".into();
    old.space_id = "list-1".into();
    old.key_id = "list-1:1".into();
    w.records.insert("c".into(), old);
    for (id, fields) in [("b", task("B", "a1")), ("c", obj(json!({ "title": "C" })))] {
        w.event(SyncEvent::Write {
            now: T0,
            record: keyless(id, "list-1"),
            fields,
        });
        w.settle();
        assert_eq!(w.done().last(), Some(&write_ok(id)));
        assert_eq!(w.records[id].key_id, "list-1:2", "{id}");
    }

    // Left out of the JSON, as a shell sends it.
    let event: SyncEvent = serde_json::from_value(json!({
        "event": "write", "now": T0, "record": { "spaceId": USER, "id": "d" }, "fields": {}
    }))
    .unwrap();
    assert!(matches!(event, SyncEvent::Write { record, .. } if record.key_id.is_empty()));
}

/// A write asks for a push soon, as `add` and `complete` do, so a change made on a phone goes out
/// without waiting for the next sync (YAFjltcK: the Android app's tasks never left it). A failed
/// one doesn't.
#[test]
fn a_write_asks_for_a_push_soon() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    assert_eq!(w.done(), [write_ok("a")]);
    assert!(w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    w.notes.clear();
    w.event(SyncEvent::Write {
        now: T0,
        record: at("b"),
        fields: obj(json!({ "title": "no order" })),
    });
    w.settle();
    assert!(!w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
}

/// The first sync that works puts this device on the user's list of their devices, so their other
/// devices can tell its edits from someone else's, and asks for a push of it; no later sync writes
/// it again, an engine opened again neither. One that failed doesn't, and it isn't counted as a
/// change the user made.
#[cfg(feature = "screens")]
#[test]
fn the_first_sync_that_works_lists_this_device() {
    let devices = |w: &World| {
        w.records
            .values()
            .filter_map(|r| r.payload.as_ref())
            .filter(|p| p.get("type") == Some(&json!("device")))
            .map(|p| p["fields"]["ua"].clone())
            .collect::<Vec<_>>()
    };
    let mut w = World::new(SEED);
    w.refuse = Some((503, Vec::new()));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(devices(&w), Vec::<Value>::new());
    w.refuse = None;
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done(), [SYNC_OK]);
    assert_eq!(devices(&w), [json!("Android app")]);
    assert!(w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    // The next one brings it to the server and writes nothing more.
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.server.len(), 1);
    assert!(!w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    w.notes.clear();
    w.event(SyncEvent::Open {
        now: T0,
        user_id: USER.into(),
        before_merge: false,
    });
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert!(!w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    assert_eq!(devices(&w).len(), 1);
}

/// What [`SyncOp::FirstSync`] said, in order.
fn first_sync(notes: &[SyncOp]) -> Vec<(bool, u64)> {
    notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::FirstSync { on, pulled } => Some((*on, *pulled)),
            _ => None,
        })
        .collect()
}

/// `sync.first-sync`: an engine with nothing pulled yet (a new device) says at its first sync
/// that it's on, counts what each page brings, and says once it's through; the next sync says
/// nothing.
#[test]
fn a_new_devices_first_sync_is_told_with_what_it_pulled_until_it_is_through() {
    let mut w = World::new(SEED);
    assert_eq!(first_sync(&w.notes_at_open), []);
    let stamp = stamp();
    w.incoming = vec![incoming("a", "A", &stamp, 1), incoming("b", "B", &stamp, 2)];
    w.seq = 2;
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(w.done(), [SYNC_OK]);
    assert_eq!(first_sync(&w.notes), [(true, 0), (true, 2), (false, 2)]);
    // Through before the sync's end, so the shell shows the tasks as it hears the sync worked.
    let through = w
        .notes
        .iter()
        .position(|n| matches!(n, SyncOp::FirstSync { on: false, .. }));
    let done = w
        .notes
        .iter()
        .position(|n| matches!(n, SyncOp::Done { .. }));
    assert!(through.unwrap() < done.unwrap(), "{:?}", w.notes);
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(first_sync(&w.notes), []);
}

/// A first sync that can't reach the server stays on (the shell says so, and the next sync
/// tries again); a device that has pulled before has no first sync.
#[test]
fn a_failed_first_sync_stays_on_and_a_device_that_synced_before_has_none() {
    let mut w = World::new(SEED);
    w.refuse = Some((502, b"<html>Bad gateway</html>".to_vec()));
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(first_sync(&w.notes), [(true, 0)]);
    w.refuse = None;
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    // Its page (none) counted, then through.
    assert_eq!(first_sync(&w.notes), [(true, 0), (false, 0)]);

    let cursors = format!(r#"{{"{USER}":1}}"#);
    let mut w = World::with_meta(SEED, false, [("keyedIds", "2"), ("cursors", &cursors)]);
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(first_sync(&w.notes), []);
}

/// A local profile (`onboarding.local-mode`) opens its engine and never syncs: nothing pulled,
/// yet no first sync to show over its tasks (the web's `!local`).
#[test]
fn an_engine_that_never_syncs_has_no_first_sync() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    assert_eq!(first_sync(&w.notes_at_open), []);
    assert_eq!(first_sync(&w.notes), []);
}

/// What [`SyncOp::LeftOut`] said.
fn left_out(notes: &[SyncOp]) -> Vec<&str> {
    notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::LeftOut { code } => Some(code.as_str()),
            _ => None,
        })
        .collect()
}

/// `sync.limits`: a sync that left lists out at their owner's storage limit says which limit,
/// after its `idle` status: the user's own account, or only a shared list's owner's. A sync that
/// left nothing out says nothing.
#[test]
fn lists_left_out_at_the_storage_limit_name_whose_account_is_full() {
    let mut w = World::new(SEED);
    w.spaces = vec![json!({"id": "shared1", "kind": "list", "role": "editor", "members": 2})];
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(left_out(&w.notes), Vec::<&str>::new());

    w.full = vec!["shared1".into()];
    w.write("b", "B");
    w.settle();
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(left_out(&w.notes), ["shared_storage_full"]);
    let idle = w
        .notes
        .iter()
        .position(|n| matches!(n, SyncOp::Status { status, .. } if status == "idle"));
    let told = w
        .notes
        .iter()
        .position(|n| matches!(n, SyncOp::LeftOut { .. }));
    assert!(idle.unwrap() < told.unwrap(), "{:?}", w.notes);

    w.full = vec!["shared1".into(), USER.into()];
    w.write("c", "C");
    w.settle();
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(left_out(&w.notes), ["storage_full"]);
}

/// `sync.limits`: a sync that got through but for a change the server refuses says so, every time
/// until the server has it; a full list comes first.
#[test]
fn changes_the_server_refuses_are_told_after_the_sync() {
    let mut w = World::new(SEED);
    w.spaces = vec![json!({"id": "shared1", "kind": "list", "role": "editor", "members": 2})];
    w.bad = vec!["b".into()];
    for id in ["a", "b", "c"] {
        w.write(id, id);
        w.settle();
    }
    for _ in 0..2 {
        w.notes.clear();
        w.event(SyncEvent::Sync { now: T0 });
        w.settle();
        assert_eq!(left_out(&w.notes), ["changes_refused"]);
    }
    assert!(w.server.contains_key("a") && w.server.contains_key("c"));
    assert!(!w.server.contains_key("b"));

    w.full = vec!["shared1".into()];
    w.write("d", "D");
    w.settle();
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(left_out(&w.notes), ["shared_storage_full"]);

    // Edited: sent again, and the server takes it now.
    w.full.clear();
    w.bad.clear();
    w.write("b", "B2");
    w.settle();
    w.notes.clear();
    w.event(SyncEvent::Sync { now: T0 });
    w.settle();
    assert_eq!(left_out(&w.notes), Vec::<&str>::new());
    assert!(w.server.contains_key("b"));
}

/// Typing on in a description that this device put a link's title into: the line is there once,
/// as typed (xPVCgqqw).
#[cfg(feature = "screens")]
#[test]
fn typing_on_after_a_link_got_its_title_keeps_one_line() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    let typed = |w: &mut World, was: &str, text: &str| {
        w.event(SyncEvent::WriteText {
            now: T0,
            record: at("a"),
            field: "body".into(),
            text: text.into(),
            was: was.into(),
        });
        w.settle();
        w.records["a"].payload.as_ref().unwrap()["fields"]["body"].clone()
    };
    let link = "https://example.com/on";
    assert_eq!(typed(&mut w, "", link), link);
    w.step(Input::Event(Event::Add(AddEvent::LinkTitles {
        now: T0,
        id: "a".into(),
        titles: BTreeMap::from([(link.to_owned(), "Page".to_owned())]),
    })));
    w.settle();
    let body = w.records["a"].payload.as_ref().unwrap()["fields"]["body"].clone();
    assert_eq!(body, "[Page](https://example.com/on)");
    let more = format!("{link} for Anna");
    assert_eq!(typed(&mut w, link, &more), more.as_str());
}

/// A link's title stays while another line is changed on both sides, whether the screen shows the
/// title already or not (xPVCgqqw).
#[cfg(feature = "screens")]
#[test]
fn a_links_title_stays_when_both_change_another_line() {
    for (sep, shown) in [("\n", true), ("\n\n", true), ("\n", false), ("\n\n", false)] {
        let mut w = World::new(SEED);
        w.write("a", "A");
        w.settle();
        let typed = |w: &mut World, was: &str, text: &str| {
            w.event(SyncEvent::WriteText {
                now: T0,
                record: at("a"),
                field: "body".into(),
                text: text.into(),
                was: was.into(),
            });
            w.settle();
            w.records["a"].payload.as_ref().unwrap()["fields"]["body"].clone()
        };
        let link = "https://example.com/on";
        let page = "[Page](https://example.com/on)";
        let raw = format!("{link}{sep}milk");
        typed(&mut w, "", &raw);
        w.step(Input::Event(Event::Add(AddEvent::LinkTitles {
            now: T0,
            id: "a".into(),
            titles: BTreeMap::from([(link.to_owned(), "Page".to_owned())]),
        })));
        w.settle();
        let titled = format!("{page}{sep}milk");
        // Another device's change of the last line, which the screen here doesn't show.
        typed(&mut w, &titled, &format!("{page}{sep}oat milk"));
        let first = if shown { page } else { link };
        assert_eq!(
            typed(
                &mut w,
                &format!("{first}{sep}milk"),
                &format!("{first}{sep}milk 2")
            ),
            format!("{page}{sep}oat milk\nmilk 2"),
            "{sep:?}, shown: {shown}"
        );
    }
}

/// Saves of a description that overlap, answered in whatever order: a write made again because the
/// other was stored first still leaves what was typed once, and the line that came in since
/// (xPVCgqqw).
#[test]
fn overlapping_saves_of_a_description_are_there_once() {
    // What's stored, what another device makes of it, the saves over the first, and the end.
    let cases = [
        (
            "milk\neggs",
            "oat milk\neggs",
            &["milk 2\neggs", "milk 2 l\neggs", "milk 2 li\neggs"][..],
            "oat milk\nmilk 2 li\neggs",
        ),
        // A line changed and then deleted
        (
            "milk\neggs",
            "milk\neggs\ntea",
            &["milk 1\neggs", "milk 2\neggs", "eggs"],
            "eggs\ntea",
        ),
        // Typed, and back as it was
        (
            "a\nb\nmilk\nz",
            "a\nb\nmilk\nz",
            &["a\nb\nm1\nz", "a\nm1\nz", "a\nb\nmilk\nz"],
            "a\nb\nmilk\nz",
        ),
        // Beside a line the other deleted
        (
            "a\nb\nmilk\nz",
            "T\na\nb\nmilk",
            &["a\nb\nmilk\nn1\nz", "a\nb\nn1\nz"],
            "T\na\nb\nn1",
        ),
        // Put back what the save before it took out, and the other way round, a line above meanwhile
        (
            "a\nb\nmilk\nz",
            "T\na\nb\nmilk\nz",
            &["a\nb\nz", "a\nb\nmilk\nz"],
            "T\na\nb\nmilk\nz",
        ),
        (
            "a\nb\nmilk\nz",
            "T\na\nb\nmilk\nz",
            &["a\nb\nm1\nz", "a\nb\nz"],
            "T\na\nb\nz",
        ),
    ];
    for (order, (first, theirs, saves, end)) in
        (0..256_usize).flat_map(|order| cases.iter().map(move |c| (order, c)))
    {
        let mut w = World::new(SEED);
        w.write("a", "A");
        w.settle();
        let typed = |w: &mut World, was: &str, text: &str| {
            w.event(SyncEvent::WriteText {
                now: T0,
                record: at("a"),
                field: "body".into(),
                text: text.into(),
                was: was.into(),
            });
        };
        typed(&mut w, "", first);
        w.settle();
        typed(&mut w, first, theirs);
        w.settle();
        // The screen still shows the first text.
        let mut was = first;
        for text in *saves {
            typed(&mut w, was, text);
            was = text;
        }
        for bit in 0.. {
            let ids: Vec<_> = w.open.iter().filter_map(|r| r.id).collect();
            let Some(&id) = ids.get((order >> (bit % 8) & 1).min(ids.len().saturating_sub(1)))
            else {
                break;
            };
            w.answer(id);
        }
        assert_eq!(
            w.records["a"].payload.as_ref().unwrap()["fields"]["body"],
            *end,
            "{saves:?}, order {order:08b}"
        );
    }
}

/// A description typed over a text that changed since (another device's lines, stored and not on
/// the screen yet) keeps those lines; one that's stored already, or a text nobody else changed,
/// is as typed (xPVCgqqw).
#[test]
fn a_description_typed_over_an_older_one_keeps_what_came_in_since() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    let typed = |w: &mut World, was: &str, text: &str| {
        w.event(SyncEvent::WriteText {
            now: T0,
            record: at("a"),
            field: "body".into(),
            text: text.into(),
            was: was.into(),
        });
        w.settle();
        assert_eq!(w.done().last(), Some(&write_ok("a")));
        w.records["a"].payload.as_ref().unwrap()["fields"]["body"].clone()
    };
    assert_eq!(typed(&mut w, "", "milk\n\neggs"), "milk\n\neggs");
    assert_eq!(
        typed(&mut w, "milk\n\neggs", "milk\n\neggs\n\ntea"),
        "milk\n\neggs\n\ntea"
    );
    // The other's screen still had the first text: bread goes on top there.
    assert_eq!(
        typed(&mut w, "milk\n\neggs", "bread\n\nmilk\n\neggs"),
        "bread\n\nmilk\n\neggs\n\ntea"
    );
    // Typing goes on over what was just saved, the tea not shown yet.
    assert_eq!(
        typed(&mut w, "bread\n\nmilk\n\neggs", "rye bread\n\nmilk\n\neggs"),
        "rye bread\n\nmilk\n\neggs\n\ntea"
    );
    // A line taken out here is gone, also when the other side wrote elsewhere in the text.
    assert_eq!(
        typed(&mut w, "rye bread\n\nmilk\n\neggs", "rye bread\n\neggs"),
        "rye bread\n\neggs\n\ntea"
    );
    // What's stored already stays as it is.
    assert_eq!(
        typed(&mut w, "bread\n\nmilk\n\neggs", "rye bread\n\neggs\n\ntea"),
        "rye bread\n\neggs\n\ntea"
    );
    assert_eq!(w.title("a"), Some("A"));
}

/// A sync that drops the task between a write's look at it and its storing (another device moved
/// it to another list) loses nothing: the write goes to the task where it is now, whichever
/// answer the move comes before, and never makes a task under the old ID.
#[test]
fn a_write_whose_task_moves_away_meanwhile_goes_where_it_went() {
    // Without a key it's looked up, as for the native apps.
    for (text, key) in [(true, ""), (true, "master"), (false, ""), (false, "master")] {
        let mut landed = 0;
        for before in 0.. {
            let mut w = World::new(SEED);
            w.write("a", "A");
            w.settle();
            let mut record = at("a");
            record.key_id = key.into();
            w.event(if text {
                SyncEvent::WriteText {
                    now: T0,
                    record,
                    field: "body".into(),
                    text: "milk".into(),
                    was: String::new(),
                }
            } else {
                SyncEvent::Write {
                    now: T0,
                    record,
                    fields: obj(json!({ "body": "milk", "section": "old" })),
                }
            });
            for _ in 0..before {
                let next = w.open.iter().find_map(|r| r.id);
                next.into_iter().for_each(|id| w.answer(id));
            }
            if w.open.iter().all(|r| r.id.is_none()) {
                break;
            }
            // Stored already: the move takes the words along itself.
            let mut moved = w.records.remove("a").unwrap();
            moved.id = "b".into();
            let fields = moved.payload.as_mut().unwrap()["fields"].as_object_mut();
            fields.unwrap().insert("formerIds".into(), json!(["a"]));
            w.records.insert("b".into(), moved);
            w.settle();
            assert!(
                !w.records.contains_key("a"),
                "text: {text}, key: {key:?}, step {before}"
            );
            let fields = &w.records["b"].payload.as_ref().unwrap()["fields"];
            assert_eq!(
                fields["body"], "milk",
                "text: {text}, key: {key:?}, step {before}"
            );
            if w.done().last() == Some(&write_ok("b")) {
                landed += 1;
                assert_eq!(fields.get("section"), None, "step {before}");
            } else {
                assert_eq!(w.done().last(), Some(&write_ok("a")), "step {before}");
            }
        }
        assert!(landed > 1, "text: {text}, key: {key:?}, {landed}");
    }
}

/// A write whose task is deleted for good meanwhile fails and stores nothing.
#[test]
fn a_write_whose_task_is_purged_meanwhile_makes_no_new_one() {
    let mut w = World::new(SEED);
    w.write("a", "A");
    w.settle();
    w.event(SyncEvent::Write {
        now: T0,
        record: at("a"),
        // Enough for a whole task, were it made anew.
        fields: obj(json!({ "title": "A2", "order": "a1" })),
    });
    let look = w.open.iter().find_map(|r| r.id).unwrap();
    w.answer(look);
    w.records.remove("a");
    w.settle();
    assert!(w.records.is_empty(), "{:?}", w.records);
    assert!(
        matches!(w.done().last(), Some((_, Some(_)))),
        "{:?}",
        w.done()
    );
}
