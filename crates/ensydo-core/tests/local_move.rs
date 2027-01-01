//! Moving a profile on this device only into an account and back (`sync.start`,
//! `sync.local-tasks-choice`; `features::account::local_move`): a [`Device`] plays the shell, its
//! store and its server, as `tests/sync.rs`'s `World` does. Only the native apps move a profile
//! this way (the web has its own, `move.ts`): behind `screens`.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::local_move::LocalCounts;
use ensydo_core::features::account::{AccountOp, Call as AccountCall, Outcome, Sensitive};
use ensydo_core::features::ask::place::{Choice, Provider};
use ensydo_core::features::ask::{Event as AskEvent, KeyInput};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::{
    Answer, Bytes, Core, Effect, Event, Input, Request, Secrets, ServerOp, StorageOp, TransferOp,
};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::js::Record;
use ensydo_types::protocol::{
    Accepted, PullResponse, PurgedRecord, PushRequest, PushResponse, ServerRecord,
};
use ensydo_types::wire::{decode_wire, encode_wire};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const T0: i64 = 1_765_000_000_000;
const LOCAL: &str = "local-profile";
const ACCOUNT: &str = "account-user";

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

/// A device: its core, store and server.
struct Device {
    core: Core,
    user: String,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    server: BTreeMap<String, ServerRecord>,
    /// The shell's files: a backup's manifest and records.
    files: BTreeMap<String, Vec<u8>>,
    seq: u64,
    /// Every request fails as offline while set.
    offline: bool,
    /// A meta key whose writes this store drops (it says they're done).
    drops: Option<&'static str>,
    /// The store fails to clear (nothing of it goes) while set.
    stuck: bool,
    /// The server takes a push and says its records were deleted for good, while set.
    purges: bool,
    /// Answers carry no time, as the native apps' don't: the core's clock is the last event's.
    untimed: bool,
    /// What the server says of its lists besides that they're the user's alone.
    shared: Value,
    open: Vec<Request>,
    /// Requests of a call left running ([`Device::start`]): not answered until [`Device::finish`].
    held: Vec<Request>,
    outcomes: Vec<(AccountCall, Outcome)>,
}

impl Device {
    /// A device whose engine is open as `user`, with `master` as its master key.
    fn open(user: &str, master: u8, seed: u8) -> Self {
        let mut d = Self::empty(seed, Some(master));
        d.user = user.to_owned();
        d.meta.insert("keyedIds".into(), "2".into());
        d.open_engine();
        d
    }

    fn empty(seed: u8, master: Option<u8>) -> Self {
        Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([seed; 32]),
                master_key: master.map(|m| Zeroizing::new([m; 32])),
            }),
            user: String::new(),
            records: BTreeMap::new(),
            meta: BTreeMap::new(),
            server: BTreeMap::new(),
            files: BTreeMap::new(),
            seq: 0,
            offline: false,
            drops: None,
            stuck: false,
            purges: false,
            untimed: false,
            shared: Value::Null,
            open: Vec::new(),
            held: Vec::new(),
            outcomes: Vec::new(),
        }
    }

    fn open_engine(&mut self) {
        let user = self.user.clone();
        self.step(Event::Sync(SyncEvent::Open {
            now: T0,
            user_id: user,
            before_merge: false,
        }));
    }

    fn step(&mut self, event: Event) {
        self.run(Input::Event(event));
    }

    /// Starts `event` and leaves it running: its requests wait unanswered.
    fn start(&mut self, event: Event) {
        let step = self.core.step(Input::Event(event));
        let Ok(requests) = step.output else {
            panic!("refused: {:?}", step.output)
        };
        self.held
            .extend(requests.into_iter().filter(|r| r.id.is_some()));
        assert!(!self.held.is_empty(), "it ended at once");
    }

    /// Lets what [`Device::start`] left running go on to its end.
    fn finish(&mut self) {
        self.open.append(&mut self.held);
        self.run_open();
    }

    fn run(&mut self, input: Input) {
        let step = self.core.step(input);
        let Ok(requests) = step.output else {
            panic!("refused: {:?}", step.output)
        };
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Account(AccountOp::Done { call, result })) => {
                    self.outcomes.push((call.clone(), result.clone()));
                }
                (None, _) => {}
            }
        }
        self.run_open();
    }

    fn run_open(&mut self) {
        while let Some(r) = (!self.open.is_empty()).then(|| self.open.remove(0)) {
            // A model takes its time.
            if matches!(r.effect, Effect::Model(_)) {
                self.held.push(r);
                continue;
            }
            let answer = self.carry_out(&r.effect);
            let id = r.id.unwrap();
            let step = self.core.step(if self.untimed {
                Input::Answer { id, answer }
            } else {
                Input::AnswerAt {
                    id,
                    now: T0,
                    answer,
                }
            });
            let Ok(requests) = step.output else {
                panic!("refused: {:?}", step.output)
            };
            for r in requests {
                match (&r.id, &r.effect) {
                    (Some(_), _) => self.open.push(r),
                    (None, Effect::Account(AccountOp::Done { call, result })) => {
                        self.outcomes.push((call.clone(), result.clone()));
                    }
                    (None, _) => {}
                }
            }
        }
    }

    /// An account event; its outcome.
    fn account(&mut self, event: Value) -> Outcome {
        let mut e = event;
        e["feature"] = json!("account");
        e["now"] = json!(T0);
        self.outcomes.clear();
        self.step(serde_json::from_value(e).unwrap());
        assert_eq!(self.outcomes.len(), 1, "{:?}", self.outcomes);
        self.outcomes.remove(0).1
    }

    fn sync(&mut self) {
        self.step(Event::Sync(SyncEvent::Sync { now: T0 }));
    }

    /// An event of another feature, now.
    fn event(&mut self, mut event: Value) {
        event["now"] = json!(T0);
        self.step(serde_json::from_value(event).unwrap());
    }

    /// The id of the list named `name`.
    fn list(&self, name: &str) -> String {
        let of = |r: &&LocalRecord| {
            let p = r.payload.as_ref();
            p.is_some_and(|p| p["type"] == "list" && p["fields"]["name"] == name)
        };
        self.records.values().find(of).unwrap().id.clone()
    }

    fn write(&mut self, space: &str, id: &str, fields: Value) {
        self.step(Event::Sync(SyncEvent::Write {
            now: T0,
            record: RecordRef {
                space_id: space.into(),
                id: id.into(),
                key_id: "master".into(),
            },
            fields: obj(fields),
        }));
    }

    /// The titles of the tasks here.
    fn titles(&self) -> Vec<String> {
        let mut t: Vec<String> = self
            .records
            .values()
            .filter_map(|r| {
                let p = r.payload.as_ref()?;
                (p["type"] == "item").then(|| p["fields"]["title"].as_str().unwrap().to_owned())
            })
            .collect();
        t.sort();
        t
    }

    fn carry_out(&mut self, effect: &Effect) -> Answer {
        match effect {
            Effect::Storage(op) => self.store(op),
            Effect::Compute(op) => ensydo_core::compute(op.clone()),
            Effect::Server(op) => self.serve(op),
            Effect::Transfer(op) => self.transfer(op),
            other => panic!("not a request: {other:?}"),
        }
    }

    fn transfer(&mut self, op: &TransferOp) -> Answer {
        match op {
            TransferOp::Append { file, bytes } => {
                let f = self.files.entry(file.clone()).or_default();
                f.extend_from_slice(&bytes.0);
                Answer::Done
            }
            TransferOp::Discard { file } => {
                self.files.remove(file);
                Answer::Done
            }
            TransferOp::Read { file, offset, len } => {
                let data = &self.files[file];
                let at = usize::try_from(*offset).unwrap().min(data.len());
                let end = (at + *len as usize).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data[at..end].to_vec()),
                }
            }
            other => panic!("no attachments here: {other:?}"),
        }
    }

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
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::ChildrenOf { .. } => Answer::Records { records: vec![] },
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records
                        .insert(row.record.id.clone(), row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
            }
            StorageOp::RemoveUnchanged { revs } => {
                for r in revs {
                    self.records.remove(&r.id);
                }
                Answer::Ids { ids: vec![] }
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                if self.drops != Some(key.as_str()) {
                    self.meta.insert(key.clone(), value.clone());
                }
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
            StorageOp::Clear if self.stuck => Answer::Failed {
                message: "disk I/O error".into(),
            },
            StorageOp::Clear => {
                self.records.clear();
                self.meta.clear();
                Answer::Done
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::Calendars => Answer::Calendars { calendars: vec![] },
            StorageOp::PutCalendar { .. }
            | StorageOp::TouchCalendar { .. }
            | StorageOp::RemoveCalendars { .. } => Answer::Done,
        }
    }

    /// The account's server: every push accepted, deletions too; a pull brings no records.
    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, body, .. } = op else {
            panic!("no file transfers here: {op:?}")
        };
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        match path.as_str() {
            // The lists it has are the user's.
            "/sync/pull" => Answer::Response {
                status: 200,
                body: encode_wire(&PullResponse {
                    pushed: Vec::new(),
                    spaces: std::iter::once((&self.user, "personal"))
                        .chain(
                            self.server
                                .values()
                                .filter(|r| r.id == r.space_id)
                                .map(|r| (&r.id, "list")),
                        )
                        .map(|(id, kind)| {
                            let mut info =
                                obj(json!({"id": id, "kind": kind, "role": "owner", "members": 1}));
                            if kind == "list" {
                                info.extend(obj(self.shared.clone()));
                            }
                            serde_json::from_value(Value::Object(info)).unwrap()
                        })
                        .collect(),
                    records: vec![],
                    purged: vec![],
                    cursors: Record(vec![(self.user.clone(), self.seq)]),
                    more: false,
                    epoch: Some("e1".into()),
                    restart: None,
                    shares: None,
                    identity: None,
                    trash: None,
                })
                .unwrap(),
            },
            "/sync/push" => {
                let request: PushRequest = decode_wire(body).unwrap();
                self.server.retain(|id, r| {
                    !request.purges.iter().any(|p| p.id == *id)
                        && !request.delete_spaces.contains(&r.space_id)
                });
                let mut accepted = Vec::new();
                let mut purged = Vec::new();
                for r in &request.records {
                    self.seq += 1;
                    if self.purges {
                        purged.push(PurgedRecord {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            seq: self.seq,
                        });
                    }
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
                Answer::Response {
                    status: 200,
                    body: encode_wire(&PushResponse {
                        accepted,
                        conflicts: vec![],
                        purged,
                        deleted_spaces: vec![],
                        refused: None,
                        full: None,
                        paused: None,
                    })
                    .unwrap(),
                }
            }
            other => panic!("not a sync endpoint: {other}"),
        }
    }
}

/// A local profile as Get started makes it: its key made and kept on this device, its engine open.
fn local() -> Device {
    let mut d = Device::empty(1, None);
    assert_eq!(
        d.account(json!({"event": "startLocal", "userId": LOCAL})),
        Outcome::Unlocked { unlocked: true }
    );
    d.user = LOCAL.into();
    d.meta.insert("keyedIds".into(), "2".into());
    d.open_engine();
    d
}

/// A local profile with two tasks and a list, packed: its bundle and counts.
fn packed() -> (Device, Sensitive, LocalCounts) {
    let mut d = local();
    d.write(
        LOCAL,
        "t1",
        json!({"title": "Water the plants", "order": "a0"}),
    );
    d.write(LOCAL, "t2", json!({"title": "Call mum", "order": "a1"}));
    let Outcome::LocalPacked {
        bundle,
        counts,
        user_id,
    } = d.account(json!({"event": "packLocal"}))
    else {
        panic!("not packed")
    };
    assert_eq!(user_id, LOCAL);
    (d, bundle, counts)
}

/// [`Outcome::LocalAdded`]'s `synced`, `skipped` and `moved`.
fn added(o: Outcome) -> (bool, u64, Option<String>) {
    let Outcome::LocalAdded {
        synced,
        skipped,
        moved,
    } = o
    else {
        panic!("not added: {o:?}")
    };
    (synced, skipped, moved)
}

/// `sync.start`: the local profile's data leaves as a bundle, and the store is cleared only for
/// one that holds all of it.
// @feature:sync.start
#[test]
fn start_syncing_packs_the_profile_and_clears_the_store_only_for_its_whole_bundle() {
    let (mut d, bundle, counts) = packed();
    assert_eq!(counts.tasks, 2);
    assert!(!counts.nothing_made());
    // The bundle holds no plain title.
    assert!(!bundle.expose().contains("Water"));
    // A task written after it was packed: that bundle no longer holds everything.
    d.write(LOCAL, "t3", json!({"title": "Later", "order": "a2"}));
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("changed"))
    );
    assert_eq!(d.titles().len(), 3);
    let Outcome::LocalPacked { bundle, .. } = d.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );
    assert!(d.records.is_empty() && d.meta.is_empty());
}

/// Into an account (Add, or a new one): the tasks come over, readable under the account's own
/// key, and the server gets them all.
// @feature:sync.start
// @feature:sync.local-tasks-choice
#[test]
fn the_local_tasks_go_into_an_account_and_reach_its_server() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.write(
        ACCOUNT,
        "own",
        json!({"title": "Account's own", "order": "a0"}),
    );
    account.sync();
    let (synced, skipped, _) = added(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
    );
    assert!(synced);
    assert_eq!(skipped, 0);
    assert_eq!(
        account.titles(),
        ["Account's own", "Call mum", "Water the plants"]
    );
    // All of it on the server, none of it under the profile's id.
    assert!(account.server.len() >= 3);
    assert!(account.records.values().all(|r| r.space_id != LOCAL));
    // Added again (a move cut short): nothing new.
    let before = account.records.len();
    assert!(
        added(
            account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true}))
        )
        .0
    );
    assert_eq!(account.records.len(), before);
}

/// Offline before the account was ever pulled: nothing changes, it says so (the shell asks again).
// @feature:sync.local-tasks-choice
#[test]
fn adding_waits_for_the_whole_account() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.offline = true;
    assert_eq!(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
        Outcome::Failed(Failure::code("unreachable"))
    );
    assert!(account.titles().is_empty());
}

/// A sync that gets through, with the account still not all here: not "offline" (the shell
/// would say so and try again at each sync), its own code, and nothing changes (a1jkqT0O round
/// 6, L-f).
// @feature:sync.local-tasks-choice
#[test]
fn an_account_not_all_here_after_a_sync_that_got_through_is_not_offline() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.drops = Some("pulledAll");
    assert_eq!(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
        Outcome::Failed(Failure::code("not_pulled"))
    );
    assert!(account.titles().is_empty());
    // Once it's all here, it goes in.
    account.drops = None;
    let (synced, _, _) = added(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
    );
    assert!(synced);
    assert_eq!(account.titles(), ["Call mum", "Water the plants"]);
}

/// Keep using this device only (or Start syncing given up): the profile comes back as it was,
/// its key kept here, its tasks with it; a store bound to an account is never written over.
// @feature:sync.local-tasks-choice
#[test]
fn the_profile_comes_back_from_its_bundle_but_never_over_another_binding() {
    let (_, bundle, _) = packed();
    let mut d = Device::empty(3, None);
    assert_eq!(
        d.account(json!({"event": "restoreLocal", "bundle": bundle.expose()})),
        Outcome::LocalRestored {
            user_id: LOCAL.into()
        }
    );
    d.user = LOCAL.into();
    d.open_engine();
    assert_eq!(
        added(d.account(json!({"event": "addLocal", "bundle": bundle.expose()}))),
        (true, 0, None)
    );
    assert_eq!(d.titles(), ["Call mum", "Water the plants"]);
    // The next cold start opens it as a local profile does.
    let mut again = Device::empty(4, None);
    again.meta = d.meta.clone();
    assert_eq!(
        again.account(json!({"event": "startLocal", "userId": LOCAL})),
        Outcome::Unlocked { unlocked: true }
    );
    // Bound to another already: refused, nothing written.
    let mut other = Device::empty(5, None);
    other.account(json!({"event": "startLocal", "userId": "another-profile"}));
    let kept = other.meta.clone();
    assert_eq!(
        other.account(json!({"event": "restoreLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("bound"))
    );
    assert_eq!(other.meta, kept);
}

/// An edit made between the pack and the leave (while the shell kept the bundle) keeps its id:
/// the leave still fails, and the store keeps the edit (review item 1).
// @feature:sync.start
#[test]
fn an_edit_after_the_pack_keeps_the_store() {
    let (mut d, bundle, _) = packed();
    d.write(LOCAL, "t1", json!({"title": "Water the roses"}));
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("changed"))
    );
    assert_eq!(d.titles(), ["Call mum", "Water the roses"]);
    // The engine is back: it writes as before, and a new pack leaves.
    d.write(LOCAL, "t2", json!({"title": "Call dad"}));
    assert_eq!(d.titles(), ["Call dad", "Water the roses"]);
    let Outcome::LocalPacked { bundle, .. } = d.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );
}

/// A store that can't be cleared: the profile didn't leave, and goes on as it was, its engine and
/// key too; once it can, it leaves.
// @feature:sync.start
#[test]
fn a_store_that_cannot_be_cleared_keeps_the_profile() {
    let (mut d, bundle, _) = packed();
    d.stuck = true;
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("not_cleared"))
    );
    assert_eq!(d.titles(), ["Call mum", "Water the plants"]);
    assert!(matches!(
        d.account(json!({"event": "safetyCode"})),
        Outcome::SafetyCode { .. }
    ));
    d.write(LOCAL, "t2", json!({"title": "Call dad"}));
    assert_eq!(d.titles(), ["Call dad", "Water the plants"]);
    d.stuck = false;
    let Outcome::LocalPacked { bundle, .. } = d.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );
    assert!(d.records.is_empty() && d.meta.is_empty());
}

/// A write still running on the engine when the leave comes: nothing is cleared under it.
// @feature:sync.start
#[test]
fn a_write_still_running_keeps_the_store() {
    let (mut d, bundle, _) = packed();
    d.start(Event::Sync(SyncEvent::Write {
        now: T0,
        record: RecordRef {
            space_id: LOCAL.into(),
            id: "t1".into(),
            key_id: "master".into(),
        },
        fields: obj(json!({"title": "Water the roses"})),
    }));
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("busy"))
    );
    d.finish();
    assert_eq!(d.titles(), ["Call mum", "Water the roses"]);
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::Failed(Failure::code("changed"))
    );
    assert_eq!(d.titles().len(), 2);
}

/// A model can take minutes to answer: what waits for it doesn't hold up the leave.
// @feature:sync.start
#[test]
fn a_request_to_a_model_does_not_keep_the_store() {
    let (mut d, bundle, _) = packed();
    d.step(Event::Ask(AskEvent::Models {
        now: T0,
        call: 1,
        provider: Provider::Ollama,
        base: "http://10.0.0.5:11434/v1".into(),
        key: KeyInput::None,
    }));
    assert_eq!(d.held.len(), 1, "asked, not answered");
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );
    assert!(d.records.is_empty() && d.meta.is_empty());
}

/// Nor does a question to one.
// @feature:sync.start
#[test]
fn a_question_to_a_model_does_not_keep_the_store() {
    let (mut d, bundle, _) = packed();
    let base = "http://10.0.0.5:11434/v1";
    d.step(Event::Ask(AskEvent::Choose {
        now: T0,
        choice: Choice {
            provider: Provider::Ollama,
            base: base.into(),
            model: "m".into(),
        },
        key: KeyInput::None,
    }));
    d.step(Event::Ask(AskEvent::Agree {
        now: T0,
        provider: Provider::Ollama,
        base: base.into(),
        shared: Default::default(),
    }));
    d.step(Event::Ask(AskEvent::Question {
        now: T0,
        call: 2,
        question: "What's next?".into(),
        earlier: Vec::new(),
    }));
    assert_eq!(d.held.len(), 1, "asked, not answered");
    assert_eq!(
        d.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );
}

/// The bundle can't carry attachments' files: a profile with any isn't packed (review item 9),
/// unless the shell says it keeps them until they're in the account (`files`).
// @feature:sync.start
#[test]
fn a_profile_with_attachments_is_not_packed() {
    let mut d = local();
    d.write(LOCAL, "t1", json!({"title": "Receipt", "order": "a0"}));
    let attach = |d: &mut Device, deleted: Value| {
        let p = d.records.get_mut("t1").unwrap().payload.as_mut().unwrap();
        p["fields"]["attachments"] = json!({"f1": {"name": "r.pdf", "type": "application/pdf", "size": 3, "key": "k", "addedAt": "2026-01-01T00:00:00.000Z", "deletedAt": deleted}});
    };
    attach(&mut d, Value::Null);
    assert_eq!(
        d.account(json!({"event": "packLocal"})),
        Outcome::Failed(Failure::code("files"))
    );
    assert!(matches!(
        d.account(json!({"event": "packLocal", "files": true})),
        Outcome::LocalPacked { .. }
    ));
    // A removed one's file goes anyway: that one is packed.
    attach(&mut d, json!("2026-01-02T00:00:00.000Z"));
    assert!(matches!(
        d.account(json!({"event": "packLocal"})),
        Outcome::LocalPacked { .. }
    ));
}

/// The bundle with one record that doesn't open.
fn spoiled(bundle: &Sensitive) -> String {
    let mut b: Value = serde_json::from_str(bundle.expose()).unwrap();
    let records = b["records"].as_array_mut().unwrap();
    let r = records.iter_mut().find(|r| r["i"] == "t1").unwrap();
    r["c"] = json!("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    b.to_string()
}

/// A record left out of an Add is never `synced`, so the shell keeps the only copy (review
/// item 5): into an account, and back into the profile.
// @feature:sync.local-tasks-choice
#[test]
fn an_add_that_left_records_out_keeps_the_bundle() {
    let (_, bundle, _) = packed();
    let spoiled = spoiled(&bundle);
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    let (synced, skipped, _) =
        added(account.account(json!({"event": "addLocal", "bundle": spoiled, "join": true})));
    assert!(!synced);
    assert!(skipped > 0);
    assert_eq!(account.titles(), ["Call mum"]);

    let mut d = Device::empty(3, None);
    d.account(json!({"event": "restoreLocal", "bundle": spoiled}));
    d.user = LOCAL.into();
    d.open_engine();
    let (synced, skipped, _) = added(d.account(json!({"event": "addLocal", "bundle": spoiled})));
    assert!(!synced);
    assert!(skipped > 0);
}

/// A Done tapped long ago (a reminder's, kept until the app opened) comes in with its own time
/// while the profile's records are read back: they're not from the future, none is left out.
// @feature:sync.start
#[test]
fn an_old_tap_during_the_restore_leaves_no_record_out() {
    let (_, bundle, _) = packed();
    let mut d = Device::empty(3, None);
    d.account(json!({"event": "restoreLocal", "bundle": bundle.expose()}));
    d.user = LOCAL.into();
    d.open_engine();
    d.untimed = true;
    d.outcomes.clear();
    d.start(
        serde_json::from_value(json!({
            "feature": "account", "event": "addLocal", "bundle": bundle.expose(), "now": T0,
        }))
        .unwrap(),
    );
    let done = json!({"feature": "reminder", "event": "done", "now": 1, "id": "gone", "occ": ""});
    d.step(serde_json::from_value(done).unwrap());
    d.finish();
    let (synced, skipped, _) = added(d.outcomes.remove(0).1);
    assert_eq!((synced, skipped), (true, 0));
    assert_eq!(d.titles(), ["Call mum", "Water the plants"]);
}

/// A server that takes the push and then says the records were deleted for good: they aren't in
/// the account, so an Add never says `synced`, nor does a check of an earlier one (the bundle, the
/// only other copy, stays). Added again, they go in.
// @feature:sync.local-tasks-choice
#[test]
fn records_the_account_does_not_keep_are_not_synced() {
    let (_, bundle, _) = packed();
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    let check = json!({"event": "checkLocal", "from": LOCAL});
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    account.purges = true;
    let (synced, skipped, _) = added(account.account(add.clone()));
    assert!(!synced);
    assert!(skipped >= 2);
    assert!(account.titles().is_empty());

    // An Add that couldn't push, pushed later: the check finds the same.
    let mut later = Device::open(ACCOUNT, 0x22, 3);
    later.sync();
    later.offline = true;
    assert!(!added(later.account(add.clone())).0);
    later.offline = false;
    later.purges = true;
    later.sync();
    let (synced, skipped, _) = added(later.account(check.clone()));
    assert!(!synced);
    assert!(skipped >= 2);

    later.purges = false;
    let (synced, skipped, _) = added(later.account(add));
    assert!(synced);
    assert_eq!(skipped, 0);
    assert_eq!(later.titles(), ["Call mum", "Water the plants"]);
    assert!(added(later.account(check)).0);
}

/// An Add that couldn't push, then `change` here before it's online again: the check says the
/// account has it all, and the tasks here are `titles`.
fn changed_before_the_push(change: impl Fn(&mut Device), titles: &[&str]) {
    let mut p = local();
    p.step(
        serde_json::from_value(json!({"feature": "lists", "event": "ensureInbox", "now": T0}))
            .unwrap(),
    );
    p.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = p.list("Garden");
    p.write(LOCAL, "t1", json!({"title": "Water", "order": "a0"}));
    p.write(LOCAL, "t2", json!({"title": "Call mum", "order": "a1"}));
    p.event(json!({"feature": "batch", "event": "move", "ids": ["t1"], "listId": garden}));
    let Outcome::LocalPacked { bundle, .. } = p.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let mut d = Device::open(ACCOUNT, 0x22, 2);
    d.sync();
    d.offline = true;
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    assert!(!added(d.account(add)).0);
    change(&mut d);
    d.offline = false;
    d.sync();
    let (synced, skipped, _) = added(d.account(json!({"event": "checkLocal", "from": LOCAL})));
    assert_eq!((synced, skipped), (true, 0));
    assert_eq!(d.titles(), titles);
}

/// What the user moves to another list, or deletes for good, after an Add isn't missing from the
/// account: no question about it, so no second copy.
// @feature:sync.local-tasks-choice
#[test]
fn what_the_user_moves_or_deletes_after_an_add_is_not_missing() {
    changed_before_the_push(|_| {}, &["Call mum", "Water"]);
    // Moved: a copy, and the original deleted for good.
    changed_before_the_push(
        |d| {
            d.event(json!({"feature": "lists", "event": "create", "name": "Plans"}));
            let plans = d.list("Plans");
            d.event(json!({"feature": "batch", "event": "move", "ids": ["t2"], "listId": plans}));
            assert!(!d.records.contains_key("t2"));
        },
        &["Call mum", "Water"],
    );
    // Deleted for good.
    changed_before_the_push(
        |d| {
            d.event(json!({"feature": "batch", "event": "trash", "ids": ["t2"]}));
            d.event(json!({"feature": "history", "event": "purgeItems", "ids": ["t2"]}));
            assert!(!d.records.contains_key("t2"));
        },
        &["Water"],
    );
    // A list deleted for good, with its task and its key.
    changed_before_the_push(
        |d| {
            let garden = d.list("Garden");
            d.event(json!({"feature": "lists", "event": "trash", "id": garden}));
            d.event(json!({"feature": "history", "event": "purgeList", "id": garden}));
            assert!(!d.records.contains_key(&garden));
        },
        &["Call mum"],
    );
}

/// A routine's history in a list goes under another id in the account (it's worked out from the
/// user's): it's looked for under that one.
// @feature:sync.local-tasks-choice
#[test]
fn a_routines_history_is_found_under_its_id_in_the_account() {
    let mut p = local();
    p.event(json!({"feature": "lists", "event": "ensureInbox"}));
    p.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = p.list("Garden");
    p.write(LOCAL, "t1", json!({"title": "Water", "order": "a0"}));
    p.event(json!({"feature": "batch", "event": "move", "ids": ["t1"], "listId": garden}));
    // The moved task's record becomes the history.
    let of = |r: &&mut LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "item");
    let log = p.records.values_mut().find(of).unwrap();
    assert_eq!(log.space_id, garden);
    let old = log.id.clone();
    let payload = log.payload.as_mut().unwrap();
    payload.insert("type".into(), json!("habitLog"));
    payload.insert(
        "fields".into(),
        json!({"habit": "h1", "user": LOCAL, "year": 2026, "days": {}}),
    );
    let Outcome::LocalPacked { bundle, .. } = p.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let mut d = Device::open(ACCOUNT, 0x22, 2);
    d.sync();
    d.offline = true;
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    let (_, skipped, _) = added(d.account(add));
    assert_eq!(skipped, 0);
    assert!(!d.records.contains_key(&old));
    let is_log = |r: &&LocalRecord| {
        let p = r.payload.as_ref();
        p.is_some_and(|p| p["type"] == "habitLog")
    };
    assert_eq!(d.records.values().filter(is_log).count(), 1);
    d.offline = false;
    let (synced, skipped, _) = added(d.account(json!({"event": "checkLocal", "from": LOCAL})));
    assert_eq!((synced, skipped), (true, 0));
}

/// Whoever took part in an Each-of-us routine on this device still does in the account.
// @feature:sync.local-tasks-choice
#[test]
fn a_routine_of_a_list_keeps_who_takes_part_in_the_account() {
    let mut p = local();
    p.event(json!({"feature": "lists", "event": "ensureInbox"}));
    p.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = p.list("Garden");
    p.write(LOCAL, "t1", json!({"title": "Water", "order": "a0"}));
    p.event(json!({"feature": "batch", "event": "move", "ids": ["t1"], "listId": garden}));
    // The moved task's record becomes the routine.
    let of = |r: &&mut LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "item");
    let payload = p.records.values_mut().find(of).unwrap();
    let payload = payload.payload.as_mut().unwrap();
    let t = payload["t"].clone();
    payload.insert("type".into(), json!("habit"));
    payload.insert(
        "fields".into(),
        json!({
            "name": "Water", "goal": { "per": "day", "count": 1 }, "order": "a0",
            "startDate": "2026-10-01", "mode": "each",
            "joined": { LOCAL: { "t": t, "fields": { "on": true } } },
        }),
    );
    let joined = |d: &Device| {
        let of = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "habit");
        let r = d.records.values().find(of).unwrap();
        r.payload.as_ref().unwrap()["fields"]["joined"].clone()
    };
    let was = joined(&p);
    assert_eq!(was[LOCAL]["fields"]["on"], json!(true));
    let Outcome::LocalPacked { bundle, .. } = p.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let mut d = Device::open(ACCOUNT, 0x22, 2);
    d.sync();
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    let (synced, skipped, _) = added(d.account(add));
    assert_eq!((synced, skipped), (true, 0));
    assert_eq!(joined(&d), json!({ ACCOUNT: was[LOCAL] }));
}

/// A task moved to another list after an Add, whose copy the server then says was deleted for
/// good: missing, as the task itself would be.
// @feature:sync.local-tasks-choice
#[test]
fn a_moved_task_the_account_does_not_keep_is_missing() {
    let (_, bundle, _) = packed();
    let mut d = Device::open(ACCOUNT, 0x22, 2);
    d.sync();
    d.event(json!({"feature": "lists", "event": "create", "name": "Plans"}));
    let plans = d.list("Plans");
    d.sync();
    d.offline = true;
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    assert!(!added(d.account(add)).0);
    d.event(json!({"feature": "batch", "event": "move", "ids": ["t2"], "listId": plans}));
    assert!(!d.records.contains_key("t2"));
    d.offline = false;
    d.purges = true;
    let (synced, skipped, _) = added(d.account(json!({"event": "checkLocal", "from": LOCAL})));
    assert!(!synced);
    // Both tasks: the one still under its id, and the copy.
    assert!(skipped >= 2, "{skipped}");
}

/// A record whose id is another one's in the account (in another space there): left out, and said
/// so, never counted as in.
// @feature:sync.local-tasks-choice
#[test]
fn a_record_whose_id_is_taken_in_another_space_is_skipped() {
    let (local, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    let mut other = local.records["t1"].clone();
    other.space_id = "another-list".into();
    other.key_id = "another-list:1".into();
    other.dirty = false;
    other.seq = 1;
    account.records.insert("t1".into(), other.clone());
    let (synced, skipped, _) =
        added(account.account(json!({"event": "addLocal", "bundle": bundle.expose()})));
    assert!(!synced);
    assert_eq!(skipped, 1);
    assert_eq!(account.records["t1"], other);
}

/// A move cut short (before the clear, or after the profile's key came back): the restore keeps
/// the store bound to the profile as it is, with everything in it (review item 4).
// @feature:sync.start
#[test]
fn the_profile_comes_back_into_its_own_store() {
    let (mut d, bundle, _) = packed();
    let kept = (d.meta.clone(), d.records.clone());
    assert_eq!(
        d.account(json!({"event": "restoreLocal", "bundle": bundle.expose()})),
        Outcome::LocalRestored {
            user_id: LOCAL.into()
        }
    );
    assert_eq!((d.meta.clone(), d.records.clone()), kept);
    // And restored twice (cut short after the first): the same.
    let mut e = Device::empty(3, None);
    e.account(json!({"event": "restoreLocal", "bundle": bundle.expose()}));
    let meta = e.meta.clone();
    assert_eq!(
        e.account(json!({"event": "restoreLocal", "bundle": bundle.expose()})),
        Outcome::LocalRestored {
            user_id: LOCAL.into()
        }
    );
    assert_eq!(e.meta, meta);
}

/// The ids the profile's lists got in an account (its Inbox here) come back with the next Add,
/// so one after the store was cleared (a forced log-out, a log-in again) merges into the same
/// lists instead of making them twice (review item 6).
// @feature:sync.local-tasks-choice
#[test]
fn an_add_after_the_store_was_cleared_keeps_the_lists_ids() {
    let mut d = local();
    d.step(
        serde_json::from_value(json!({"feature": "lists", "event": "ensureInbox", "now": T0}))
            .unwrap(),
    );
    d.write(
        LOCAL,
        "t1",
        json!({"title": "Water the plants", "order": "a0"}),
    );
    let Outcome::LocalPacked { bundle, .. } = d.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let lists = |d: &Device| -> Vec<String> {
        let mut v: Vec<String> = d
            .records
            .values()
            .filter(|r| r.id == r.space_id && r.space_id != d.user)
            .map(|r| r.id.clone())
            .collect();
        v.sort();
        v
    };
    // A new account takes everything (no join): the Inbox gets an id of the account's.
    let mut first = Device::open(ACCOUNT, 0x22, 2);
    first.sync();
    let (_, _, moved) =
        added(first.account(json!({"event": "addLocal", "bundle": bundle.expose()})));
    let moved = moved.unwrap();
    assert!(!lists(&first).is_empty());
    // The same account, its store cleared and pulled again: with what was kept, the same ids.
    let login = |seed: u8| {
        let mut d = Device::open(ACCOUNT, 0x22, seed);
        d.server = first.server.clone();
        d.seq = first.seq;
        d.records = first.records.clone();
        d.sync();
        d
    };
    let mut again = login(3);
    added(again.account(json!({"event": "addLocal", "bundle": bundle.expose(), "moved": moved})));
    assert_eq!(lists(&again), lists(&first));
    // Without it, new ones (what the kept ids prevent).
    let mut fresh = login(4);
    added(fresh.account(json!({"event": "addLocal", "bundle": bundle.expose()})));
    assert_ne!(lists(&fresh), lists(&first));
    // Another account's kept ids are no use here: left out.
    let mut other = Device::open("other-user", 0x33, 5);
    other.sync();
    added(other.account(json!({"event": "addLocal", "bundle": bundle.expose(), "moved": moved})));
    assert_ne!(lists(&other), lists(&first));
}

/// An Add cut short into an account with data of its own, then that account signed out (its store
/// cleared) and logged into again: with the kept ids, a second Add has every task and list once.
/// (Without them, a list and its tasks come twice, as in the web app; nothing is missing.)
// @feature:sync.local-tasks-choice
#[test]
fn a_second_add_into_a_used_account_has_every_task_once() {
    let mut p = local();
    p.event(json!({"feature": "lists", "event": "ensureInbox"}));
    p.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = p.list("Garden");
    p.write(LOCAL, "t1", json!({"title": "Water", "order": "a0"}));
    p.write(LOCAL, "t2", json!({"title": "Call mum", "order": "a1"}));
    p.event(json!({"feature": "batch", "event": "move", "ids": ["t1"], "listId": garden}));
    let Outcome::LocalPacked { bundle, .. } = p.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let mut add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    let mut first = Device::open(ACCOUNT, 0x22, 2);
    first.event(json!({"feature": "lists", "event": "ensureInbox"}));
    first.sync();
    let (synced, skipped, moved) = added(first.account(add.clone()));
    assert_eq!((synced, skipped), (true, 0));
    // As a new log-in has it: the account's records, nothing this device had remembered.
    let again = || {
        let mut d = Device::open(ACCOUNT, 0x22, 3);
        d.server = first.server.clone();
        d.seq = first.seq;
        d.records = first.records.clone();
        d.sync();
        d
    };
    let mut without = again();
    assert_eq!(added(without.account(add.clone())).1, 0);
    let all = without.titles();
    assert!(all.contains(&"Water".to_owned()) && all.contains(&"Call mum".to_owned()));
    add["moved"] = json!(moved.unwrap());
    let mut with = again();
    let (synced, skipped, _) = added(with.account(add));
    assert_eq!((synced, skipped), (true, 0));
    assert_eq!(with.titles(), ["Call mum", "Water"]);
    assert_eq!(with.records.len(), first.records.len());
}

/// The same with the profile come back in between (Keep using this device only) and packed again:
/// what the first Add gave back stays with the profile, so its lists still come once. A list
/// trashed in the account since doesn't take the tasks with it: it's made again (NTAfPqfC).
// @feature:sync.local-tasks-choice
#[test]
fn the_profile_keeps_what_an_add_cut_short_gave_back() {
    let mut p = local();
    p.event(json!({"feature": "lists", "event": "ensureInbox"}));
    p.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = p.list("Garden");
    p.write(LOCAL, "t1", json!({"title": "Water", "order": "a0"}));
    p.event(json!({"feature": "batch", "event": "move", "ids": ["t1"], "listId": garden}));
    let Outcome::LocalPacked { bundle, .. } = p.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let mut first = Device::open(ACCOUNT, 0x22, 2);
    first.event(json!({"feature": "lists", "event": "ensureInbox"}));
    first.sync();
    let (.., moved) =
        added(first.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})));
    // Back to the profile, and packed again.
    let mut back = Device::empty(4, None);
    back.account(json!({"event": "restoreLocal", "bundle": bundle.expose(), "moved": moved}));
    back.user = LOCAL.into();
    back.open_engine();
    added(back.account(json!({"event": "addLocal", "bundle": bundle.expose()})));
    let Outcome::LocalPacked { bundle, .. } = back.account(json!({"event": "packLocal"})) else {
        panic!("not packed")
    };
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    let names = |d: &Device| {
        let garden = |r: &&LocalRecord| {
            let p = r.payload.as_ref().unwrap();
            p["type"] == "list" && p["fields"]["name"] == "Garden"
        };
        d.records.values().filter(garden).count()
    };
    let login = |from: &Device, shared: Value| {
        let mut d = Device::open(ACCOUNT, 0x22, 3);
        d.shared = shared;
        d.server = from.server.clone();
        d.seq = from.seq;
        d.records = from.records.clone();
        d.sync();
        d
    };
    let mut again = login(&first, Value::Null);
    let (synced, skipped, _) = added(again.account(add.clone()));
    assert_eq!((synced, skipped, names(&again)), (true, 0, 1));
    assert_eq!(again.titles(), ["Water"]);

    // Others can see the list since: what comes now goes into a new one, that one stays as it is.
    let theirs = first.list("Garden");
    for shared in [
        json!({"members": 2}),
        json!({"role": "editor", "members": 2}),
        json!({"link": true}),
    ] {
        let mut d = login(&first, shared.clone());
        let inside = |d: &Device| -> Vec<LocalRecord> {
            let own = |r: &&LocalRecord| r.space_id == theirs;
            d.records.values().filter(own).cloned().collect()
        };
        let before = inside(&d);
        let (_, skipped, _) = added(d.account(add.clone()));
        assert_eq!((skipped, names(&d)), (0, 2), "{shared}");
        assert_eq!(inside(&d), before, "{shared}");
        assert_eq!(d.titles(), ["Water", "Water"]);
    }

    first.event(json!({"feature": "lists", "event": "trash", "id": first.list("Garden")}));
    first.sync();
    let mut trashed = login(&first, Value::Null);
    let before = trashed.titles().len();
    let (_, skipped, _) = added(trashed.account(add));
    assert_eq!((skipped, names(&trashed)), (0, 2));
    assert_eq!(trashed.titles().len(), before + 1);
}

/// An Add that wrote everything but couldn't push it all: `checkLocal` says when the server has it,
/// without adding the bundle again (review M1).
// @feature:sync.local-tasks-choice
#[test]
fn whether_the_account_has_an_earlier_add_is_checked_without_the_bundle() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    account.offline = true;
    // Pulled already: it adds, but can't push.
    let (synced, skipped, _) = added(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
    );
    assert!(!synced);
    assert_eq!(skipped, 0);
    let records = account.records.len();
    assert!(!added(account.account(json!({"event": "checkLocal", "from": LOCAL}))).0);
    account.offline = false;
    assert!(added(account.account(json!({"event": "checkLocal", "from": LOCAL}))).0);
    assert_eq!(account.records.len(), records);
    assert!(account.server.len() >= 2);
}

/// Once the account has had all of an Add, what is deleted for good on another device later isn't
/// missing: no question about it, so no second copy.
// @feature:sync.local-tasks-choice
#[test]
fn what_another_device_deletes_after_the_account_had_it_all_is_not_missing() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": true});
    assert!(added(account.account(add)).0);
    // As a pull does that says it's gone.
    assert!(account.records.remove("t1").is_some());
    let (synced, skipped, _) =
        added(account.account(json!({"event": "checkLocal", "from": LOCAL})));
    assert_eq!((synced, skipped), (true, 0));
}

/// An Add that couldn't push, then the store cleared (a forced log-out) and the same account
/// logged into again: the check never says synced over a store that hasn't the Add, so the
/// bundle (the only copy of what wasn't pushed) isn't dropped (round 3, H1).
// @feature:sync.local-tasks-choice
#[test]
fn a_check_over_a_cleared_store_is_not_synced() {
    let (_, bundle, _) = packed();
    let mut account = Device::open(ACCOUNT, 0x22, 2);
    account.sync();
    account.offline = true;
    let (synced, _, _) = added(
        account.account(json!({"event": "addLocal", "bundle": bundle.expose(), "join": true})),
    );
    assert!(!synced);
    // Cleared, and logged into again: nothing of the Add here, nothing to push either.
    let mut again = Device::open(ACCOUNT, 0x22, 3);
    again.sync();
    assert_eq!(
        again.account(json!({"event": "checkLocal", "from": LOCAL})),
        Outcome::Failed(Failure::code("not_here"))
    );
}

/// A profile opened as it is while its kept move can't be read: only a store still bound to it
/// opens; a cleared one gets no new key over the profile's (round 3, M1).
// @feature:sync.start
#[test]
fn opened_as_it_is_only_over_its_own_store() {
    let mut cleared = Device::empty(7, None);
    assert_eq!(
        cleared.account(json!({"event": "startLocal", "userId": LOCAL, "kept": true})),
        Outcome::Failed(Failure::code("not_bound"))
    );
    assert!(cleared.meta.is_empty());
    let mut d = local();
    assert_eq!(
        d.account(json!({"event": "startLocal", "userId": LOCAL, "kept": true})),
        Outcome::Unlocked { unlocked: true }
    );
}

/// What a profile holds names its lists: their names never reach a log (review L5).
#[test]
fn counts_debug_leaves_the_list_names_out() {
    let counts = LocalCounts {
        tasks: 1,
        lists: vec!["Secret garden".into()],
        habits: 0,
        other: 0,
    };
    assert!(!format!("{counts:?}").contains("Secret"));
}

/// Moving servers with a backup, as the app does it: a backup of what one account holds opens as
/// a profile on a new device with its recovery key, and Start syncing takes all of it into a new
/// account on the other server, the attachments' entries as they were (their files go up from the
/// stored copies: `MoveFiles`, tests/files.rs).
// @feature:backup.move-server
#[test]
fn a_backup_moves_everything_to_an_account_on_another_server() {
    // A backup's ids are UUIDs, as the apps make them.
    let old = "0b9d6a8e-2f43-4c0c-9a51-6f1d2d3e4a5b";
    let id = |n: u8| format!("7c1e1f0a-5d1b-4f8e-8d3c-2b6a9f0e1c0{n}");
    let mut a = Device::open(old, 0x33, 3);
    a.event(json!({"feature": "lists", "event": "ensureInbox"}));
    a.event(json!({"feature": "lists", "event": "create", "name": "Garden"}));
    let garden = a.list("Garden");
    a.write(old, &id(1), json!({"title": "Water", "order": "a0"}));
    a.write(old, &id(2), json!({"title": "Call mum", "order": "a1"}));
    let file = json!({"2f0c8a52-6d1e-4b7a-9c35-1e8f7a6b5c4d": {"t": "0mitvfg1s0099xf4756jv8", "fields": {"name": "r.pdf", "type": "application/pdf", "size": 3, "key": to_base64(&[7; 32]), "addedAt": "2026-01-01T00:00:00.000Z"}}});
    a.write(old, &id(3), json!({"title": "Receipt", "order": "a2"}));
    let receipt = a.records.get_mut(&id(3)).unwrap().payload.as_mut().unwrap();
    receipt["fields"]["attachments"] = file.clone();
    a.event(json!({"feature": "batch", "event": "move", "ids": [id(1)], "listId": garden}));
    a.sync();
    let Outcome::RecoveryKey { recovery_key } = a.account(json!({"event": "localRecoveryKey"}))
    else {
        panic!("no recovery key")
    };
    let key = recovery_key.expose();
    assert_eq!(
        a.account(json!({"event": "saveRecoveryKey", "typed": key})),
        Outcome::RecoveryKeySaved
    );
    let backup = json!({"event": "writeBackup", "local": true, "manifest": "m", "records": "r"});
    let Outcome::BackupWritten { records, .. } = a.account(backup) else {
        panic!("not written")
    };

    // The new device, without the old server: the backup is its profile.
    let mut b = Device::empty(4, None);
    b.files = a.files.clone();
    let from = |event: &str| json!({"event": event, "userId": LOCAL, "manifest": "m", "records": "r", "recoveryKey": key});
    assert_eq!(b.account(from("openBackup")), Outcome::BackupOpened);
    b.user = LOCAL.into();
    b.meta.insert("keyedIds".into(), "2".into());
    b.open_engine();
    let Outcome::Restored {
        restored, skipped, ..
    } = b.account(from("restoreBackup"))
    else {
        panic!("not restored")
    };
    assert_eq!((restored, skipped), (records, 0));
    let pack = json!({"event": "packLocal", "files": true});
    let Outcome::LocalPacked { bundle, counts, .. } = b.account(pack) else {
        panic!("not packed")
    };
    assert_eq!(counts.tasks, 3);
    assert_eq!(counts.lists, ["Garden"]);
    assert_eq!(
        b.account(json!({"event": "leaveLocal", "bundle": bundle.expose()})),
        Outcome::SignedOut
    );

    // The new account, just signed up for on the other server.
    let mut c = Device::open(ACCOUNT, 0x22, 5);
    c.sync();
    let add = json!({"event": "addLocal", "bundle": bundle.expose(), "join": false});
    let (synced, skipped, _) = added(c.account(add));
    assert_eq!((synced, skipped), (true, 0));
    assert_eq!(c.titles(), ["Call mum", "Receipt", "Water"]);
    let item = |title: &str| {
        let of = |r: &&LocalRecord| {
            let p = r.payload.as_ref();
            p.is_some_and(|p| p["type"] == "item" && p["fields"]["title"] == title)
        };
        c.records.values().find(of).unwrap()
    };
    assert_eq!(item("Water").space_id, c.list("Garden"));
    assert_eq!(
        item("Receipt").payload.as_ref().unwrap()["fields"]["attachments"],
        file
    );
    // All of it is on the new server, and nothing under the old account or the profile between.
    // The activity history waits in the account's store a while, as every new one does: it goes up
    // with a later push, at the latest when logging out.
    for r in c.records.values() {
        let history = r
            .payload
            .as_ref()
            .is_some_and(|p| p.get("type") == Some(&json!("log")));
        assert!(
            history || c.server.contains_key(&r.id),
            "{} isn't on the server",
            r.id
        );
        assert!(r.space_id != old && r.space_id != LOCAL);
    }
}
