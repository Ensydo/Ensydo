//! The recovery key in Settings (`features::account`, fYlVvK8D): a new one made with the current
//! password and saved once typed in again, the check that the user still has it, and its
//! schedule, on a core whose engine a [`World`] answers like a store and whose server it plays.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::account::recovery_check::{CHECKS, SINCE};
use ensydo_core::features::account::{AccountOp, Call, Outcome};
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::{
    Answer, Bytes, Computed, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, TransferOp,
};
use ensydo_kernel::keys::{wrap_with_login_key, wrap_with_recovery_key};
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::keys::{KeyBlob, KeysResponse, RecoverySlot, UnlockSlot};
use ensydo_types::protocol::{Accepted, PullResponse, PurgedRecord, PushRequest, PushResponse};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
const NOW: i64 = 1_797_418_800_000;
const PASSWORD: &str = "correct horse";
const OLD_KEY: &str = "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH";

struct Counter(u8);

impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

/// The server as the flows see it: the key blob and its rev, whether the session is fresh.
struct Server {
    keys: Option<KeysResponse>,
    /// The password's wrap key, once the client derived it (the blob's login slot is sealed with
    /// it then: the server never sees it, the test plays both sides).
    fresh: bool,
    /// Another device changed the blob before the save.
    race: bool,
    /// Changes are saved, but their answers get lost.
    lost: bool,
    paths: Vec<String>,
    /// Records deleted for good on the server: a push of one is answered `purged`.
    purged: Vec<String>,
}

struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    done: Vec<(Call, Outcome)>,
    server: Server,
    /// The login slot as the client would have made it at sign-up: sealed once the password's
    /// keys are known (the first derivation).
    login_wrap: Option<Zeroizing<[u8; 32]>>,
    /// The password typed is the account's.
    right_password: bool,
    /// The shell's files ([`TransferOp`]).
    files: BTreeMap<String, Vec<u8>>,
}

impl World {
    fn new() -> Self {
        let mut w = Self::fresh(Some(MASTER));
        w.open_engine();
        w
    }

    /// A device with nothing on it yet (no engine open), with `master_key` in memory if any.
    fn fresh(master_key: Option<[u8; 32]>) -> Self {
        Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: master_key.map(Zeroizing::new),
            }),
            records: BTreeMap::new(),
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            done: Vec::new(),
            server: Server {
                keys: None,
                fresh: false,
                race: false,
                lost: false,
                paths: Vec::new(),
                purged: Vec::new(),
            },
            login_wrap: None,
            right_password: true,
            files: BTreeMap::new(),
        }
    }

    fn open_engine(&mut self) {
        self.open_engine_as("u1");
    }

    fn open_engine_as(&mut self, user_id: &str) {
        self.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: user_id.into(),
            before_merge: false,
        }));
        self.settle();
        self.done.clear();
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Account(AccountOp::Done { call, result })) => {
                    self.done.push((call.clone(), result.clone()));
                }
                (None, _) => {}
            }
        }
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
    }

    fn account(&mut self, e: Value) -> Outcome {
        self.done.clear();
        let mut e = e;
        e["feature"] = json!("account");
        self.event(serde_json::from_value(e).unwrap());
        self.settle();
        assert_eq!(self.done.len(), 1, "{:?}", self.done);
        self.done.remove(0).1
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(ServerOp::Fetch { path, body, .. })
                    if path.starts_with("/sync/") =>
                {
                    self.serve_sync(path, body)
                }
                Effect::Server(ServerOp::Fetch {
                    method, path, body, ..
                }) => {
                    let body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
                    self.serve(&format!("{method:?}"), path, &body)
                }
                Effect::Compute(op) => {
                    let answer = ensydo_core::compute(op.clone());
                    let Answer::Computed(Computed::LoginKeys { now, .. }) = &answer else {
                        panic!("no keys")
                    };
                    if self.login_wrap.is_none() {
                        // Sign-up's: the account's own slot, from the right password.
                        assert!(self.right_password);
                        self.login_wrap = Some(Zeroizing::new(*now.wrap_key.0));
                        self.make_blob(&answer);
                    }
                    answer
                }
                Effect::Transfer(op) => self.transfer(op),
                other => panic!("not asked here: {other:?}"),
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn make_blob(&mut self, answer: &Answer) {
        let Answer::Computed(Computed::LoginKeys { now, kdf, .. }) = answer else {
            panic!("no keys")
        };
        let mut rng = Counter(0);
        let login = wrap_with_login_key(&mut rng, &MASTER, now.wrap_key.0.as_slice(), kdf).unwrap();
        let recovery = wrap_with_recovery_key(&mut rng, &MASTER, OLD_KEY).unwrap();
        self.server.keys = Some(KeysResponse {
            blob: KeyBlob {
                v: ensydo_types::js::Num,
                passphrase: UnlockSlot::Login(login),
                recovery,
            },
            rev: 3,
        });
    }

    /// Sync as the server answers it: a pull with this device's spaces and nothing new, a push
    /// taken, but `purged` for what the server deleted for good.
    fn serve_sync(&mut self, path: &str, body: &[u8]) -> Answer {
        self.server.paths.push(path.to_owned());
        let bytes = if path == "/sync/push" {
            let request: PushRequest = ensydo_types::wire::decode_wire(body).unwrap();
            let (gone, taken): (Vec<_>, Vec<_>) = request
                .records
                .iter()
                .partition(|r| self.server.purged.contains(&r.id));
            ensydo_types::wire::encode_wire(&PushResponse {
                accepted: taken
                    .iter()
                    .map(|r| Accepted {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: 1,
                    })
                    .collect(),
                conflicts: vec![],
                purged: gone
                    .iter()
                    .map(|r| PurgedRecord {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: 2,
                    })
                    .collect(),
                deleted_spaces: vec![],
                refused: None,
                full: None,
                paused: None,
            })
        } else {
            assert_eq!(path, "/sync/pull");
            let mut spaces: Vec<Value> = Vec::new();
            for r in self.records.values() {
                if !spaces.iter().any(|s| s["id"] == r.space_id) {
                    let kind = if r.space_id == USER {
                        "personal"
                    } else {
                        "list"
                    };
                    spaces.push(
                        json!({ "id": r.space_id, "kind": kind, "role": "owner", "members": 1 }),
                    );
                }
            }
            ensydo_types::wire::encode_wire(&PullResponse {
                pushed: Vec::new(),
                spaces: serde_json::from_value(Value::Array(spaces)).unwrap(),
                records: vec![],
                purged: vec![],
                cursors: ensydo_types::js::Record(vec![]),
                more: false,
                epoch: Some("e1".into()),
                restart: None,
                shares: None,
                identity: None,
                trash: None,
            })
        };
        Answer::Response {
            status: 200,
            body: bytes.unwrap(),
        }
    }

    fn serve(&mut self, method: &str, path: &str, body: &Value) -> Answer {
        self.server.paths.push(format!("{method} {path}"));
        let (status, json) = match (method, path) {
            // An older server: the parameters from before (cheap in a test, as any).
            ("Post", "/auth/password/params") => (404, Value::Null),
            ("Post", "/auth/password/verify") => {
                if self.right_password {
                    assert!(body["password"].is_string());
                    self.server.fresh = true;
                    (204, Value::Null)
                } else {
                    (401, json!({"error": "invalid_credentials"}))
                }
            }
            ("Get", "/keys") => match &self.server.keys {
                Some(k) => (200, serde_json::to_value(k).unwrap()),
                None => (404, json!({"error": "not_found"})),
            },
            ("Put", "/keys") => {
                if !self.server.fresh {
                    (403, json!({"error": "reauth_required"}))
                } else if self.server.race {
                    (409, json!({"error": "conflict"}))
                } else {
                    let mut k: KeysResponse = serde_json::from_value(body.clone()).unwrap();
                    if k.rev == self.server.keys.as_ref().unwrap().rev {
                        k.rev += 1;
                        self.server.keys = Some(k.clone());
                        if self.server.lost {
                            return Answer::Failed {
                                message: "lost".into(),
                            };
                        }
                        (200, json!({"rev": k.rev}))
                    } else {
                        (409, json!({"error": "conflict"}))
                    }
                }
            }
            other => panic!("not served: {other:?}"),
        };
        Answer::Response {
            status,
            body: if json.is_null() {
                Vec::new()
            } else {
                serde_json::to_vec(&json).unwrap()
            },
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

    fn transfer(&mut self, op: &TransferOp) -> Answer {
        match op {
            TransferOp::Append { file, bytes } => {
                self.files
                    .entry(file.clone())
                    .or_default()
                    .extend_from_slice(&bytes.0);
                Answer::Done
            }
            TransferOp::Discard { file } => {
                self.files.remove(file);
                Answer::Done
            }
            TransferOp::Read { file, offset, len } => {
                let data = self.files.get(file).cloned().unwrap_or_default();
                let at = usize::try_from(*offset).unwrap().min(data.len());
                let end = (at + *len as usize).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data[at..end].to_vec()),
                }
            }
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// The synced `tipsSeen`, as stored.
    fn seen(&self) -> Value {
        self.records
            .values()
            .filter_map(|r| r.payload.as_ref())
            .find(|p| p["type"] == "settings")
            .map_or(Value::Null, |p| p["fields"]["tipsSeen"].clone())
    }

    fn recovery_slot(&self) -> RecoverySlot {
        self.server.keys.as_ref().unwrap().blob.recovery.clone()
    }
}

fn new_key(w: &mut World) -> Outcome {
    w.account(json!({"event":"newRecoveryKey","now":NOW,"email":"a@b","current":PASSWORD}))
}

fn save(w: &mut World, typed: &str) -> Outcome {
    w.account(json!({"event":"saveRecoveryKey","now":NOW,"typed":typed}))
}

fn check(w: &mut World, typed: &str) -> Outcome {
    w.account(json!({"event":"checkRecoveryKey","now":NOW,"typed":typed}))
}

fn the_key(o: &Outcome) -> String {
    match o {
        Outcome::RecoveryKey { recovery_key } => recovery_key.expose().to_owned(),
        other => panic!("no key: {other:?}"),
    }
}

#[test]
fn a_new_key_is_saved_once_typed_again_and_replaces_the_old_one() {
    let mut w = World::new();
    let made = new_key(&mut w);
    // Shown as the web shows one: eight groups of four.
    let key = the_key(&made);
    assert_eq!(key.split('-').count(), 8);
    assert_eq!(
        serde_json::to_value(&made).unwrap()["recoveryKey"],
        json!(key)
    );
    // The password was checked by the server (which freshens the session) before the blob.
    assert_eq!(
        w.server.paths,
        [
            "Post /auth/password/params",
            "Post /auth/password/verify",
            "Get /keys"
        ]
    );
    let before = w.recovery_slot();
    // Nothing is saved until it's typed in again; a wrong or malformed one isn't.
    assert_eq!(
        save(&mut w, OLD_KEY),
        Outcome::Failed(Failure::code("not_same"))
    );
    assert_eq!(
        save(&mut w, "nope"),
        Outcome::Failed(Failure::code("not_same"))
    );
    assert_eq!(w.recovery_slot(), before);
    // Typed loosely (lower case, no dashes) it's the same key, as `sameRecoveryKey`.
    let loose = key.replace('-', " ").to_lowercase();
    assert_eq!(save(&mut w, &loose), Outcome::RecoveryKeySaved);
    assert_ne!(w.recovery_slot(), before);
    assert_eq!(w.server.keys.as_ref().unwrap().rev, 4);
    // The new key opens the data; the old one no longer does.
    assert_eq!(
        check(&mut w, &key),
        Outcome::RecoveryKeyChecked { right: true }
    );
    assert_eq!(
        check(&mut w, OLD_KEY),
        Outcome::RecoveryKeyChecked { right: false }
    );
    // Saved once: a second save has nothing to save.
    assert_eq!(
        save(&mut w, &key),
        Outcome::Failed(Failure::code("no_new_key"))
    );
}

#[test]
fn a_wrong_password_makes_no_key() {
    let mut w = World::new();
    // The account's slot, from its own password first.
    w.right_password = true;
    let made = new_key(&mut w);
    assert!(matches!(made, Outcome::RecoveryKey { .. }));
    let mut w2 = World::new();
    w2.server.keys = w.server.keys.clone();
    w2.login_wrap = w.login_wrap.clone();
    w2.right_password = false;
    assert_eq!(
        new_key(&mut w2),
        Outcome::Failed(Failure {
            status: Some(401),
            ..Failure::code("invalid_credentials")
        })
    );
    assert!(!w2.server.paths.iter().any(|p| p == "Get /keys"));
    assert_eq!(
        save(&mut w2, OLD_KEY),
        Outcome::Failed(Failure::code("no_new_key"))
    );
}

#[test]
fn a_password_that_does_not_open_the_blob_makes_no_key() {
    let mut w = World::new();
    new_key(&mut w);
    // The server took the password, but the blob's login slot is sealed for another master key
    // (another account's keys): `confirmSecret` refuses.
    let mut rng = Counter(9);
    let other = [0x11; 32];
    let blob = &mut w.server.keys.as_mut().unwrap().blob;
    let UnlockSlot::Login(slot) = &blob.passphrase else {
        panic!("a login slot")
    };
    let kdf = ensydo_kernel::keys::login_slot_kdf(slot);
    let wrap = w.login_wrap.clone().unwrap();
    blob.passphrase =
        UnlockSlot::Login(wrap_with_login_key(&mut rng, &other, wrap.as_slice(), &kdf).unwrap());
    assert_eq!(
        new_key(&mut w),
        Outcome::Failed(Failure::code("wrong_password"))
    );
}

#[test]
fn a_blob_changed_meanwhile_keeps_the_old_key() {
    let mut w = World::new();
    let key = the_key(&new_key(&mut w));
    let before = w.recovery_slot();
    w.server.race = true;
    assert_eq!(
        save(&mut w, &key),
        Outcome::Failed(Failure::code("keys_changed"))
    );
    assert_eq!(w.recovery_slot(), before);
    // The user starts over.
    assert_eq!(
        save(&mut w, &key),
        Outcome::Failed(Failure::code("no_new_key"))
    );
}

#[test]
fn a_save_whose_answer_got_lost_is_saved_on_the_next_try() {
    let mut w = World::new();
    let key = the_key(&new_key(&mut w));
    w.server.lost = true;
    assert!(matches!(save(&mut w, &key), Outcome::Failed(_)));
    w.server.lost = false;
    // The server has the new key by now, so the old one opens nothing.
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
    assert_eq!(
        check(&mut w, &key),
        Outcome::RecoveryKeyChecked { right: true }
    );
}

#[test]
fn a_stale_sign_in_can_try_the_save_again() {
    let mut w = World::new();
    let key = the_key(&new_key(&mut w));
    w.server.fresh = false;
    assert_eq!(
        save(&mut w, &key),
        Outcome::Failed(Failure {
            status: Some(403),
            ..Failure::code("reauth_required")
        })
    );
    w.server.fresh = true;
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
}

#[test]
fn the_check_and_its_schedule() {
    let mut w = World::new();
    // The account's blob, as made at sign-up.
    new_key(&mut w);
    let day = 86_400_000;
    // First seen: the schedule starts, nothing is asked.
    let due = |w: &mut World, now: i64| w.account(json!({"event":"recoveryCheckDue","now":now}));
    assert_eq!(due(&mut w, NOW), Outcome::RecoveryCheck { due: false });
    assert_eq!(w.seen()[SINCE], "2026-12-16T11:00:00.000Z");
    assert_eq!(
        due(&mut w, NOW + 13 * day),
        Outcome::RecoveryCheck { due: false }
    );
    assert_eq!(
        due(&mut w, NOW + 14 * day),
        Outcome::RecoveryCheck { due: true }
    );
    // Not now: a week.
    let later = w.account(json!({"event":"recoveryCheckLater","now":NOW + 14 * day}));
    assert_eq!(later, Outcome::RecoveryCheck { due: false });
    assert_eq!(
        due(&mut w, NOW + 20 * day),
        Outcome::RecoveryCheck { due: false }
    );
    assert_eq!(
        due(&mut w, NOW + 21 * day),
        Outcome::RecoveryCheck { due: true }
    );
    // A wrong answer changes nothing; a right one counts.
    assert_eq!(
        check(&mut w, "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHJ"),
        Outcome::RecoveryKeyChecked { right: false }
    );
    assert_eq!(w.seen().get(CHECKS), None);
    assert_eq!(
        check(&mut w, OLD_KEY),
        Outcome::RecoveryKeyChecked { right: true }
    );
    assert_eq!(w.seen()[CHECKS], "1");
    // Malformed: it can't be a key.
    assert_eq!(
        check(&mut w, "x"),
        Outcome::Failed(Failure {
            message: Some("A recovery key has 32 letters and digits".into()),
            ..Failure::code("failed")
        })
    );
    // A new key starts the schedule over.
    let key = the_key(&new_key(&mut w));
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
    assert_eq!(w.seen().get(CHECKS), None);
}

#[test]
fn locked_it_does_nothing() {
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new(SEED),
        master_key: None,
    });
    for e in [
        json!({"feature":"account","event":"newRecoveryKey","now":NOW,"email":"a@b","current":PASSWORD}),
        json!({"feature":"account","event":"checkRecoveryKey","now":NOW,"typed":OLD_KEY}),
    ] {
        let requests = core.update(serde_json::from_value(e).unwrap());
        let done: Vec<_> = requests
            .iter()
            .filter_map(|r| match &r.effect {
                Effect::Account(AccountOp::Done { result, .. }) => Some(result.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(done, [Outcome::Failed(Failure::code("locked"))]);
    }
}

#[test]
fn the_new_key_stays_out_of_debug() {
    let mut w = World::new();
    let made = new_key(&mut w);
    let key = the_key(&made);
    assert!(!format!("{made:?}").contains(&key));
    let event: Event = serde_json::from_value(
        json!({"feature":"account","event":"saveRecoveryKey","now":NOW,"typed":key}),
    )
    .unwrap();
    assert!(!format!("{event:?}").contains(&key));
}

// Local mode's backups (backup.local-setup, backup.download, backup.restore)

/// The local profile's user.
const USER: &str = "0b9d6a8e-2f43-4c0c-9a51-6f1d2d3e4a5b";

/// A local profile on its own device, its engine open.
fn local_world() -> World {
    let mut w = World::fresh(Some(MASTER));
    w.open_engine_as(USER);
    w
}

impl World {
    fn write_backup(&mut self) -> Outcome {
        self.account(
            json!({"event":"writeBackup","now":NOW,"local":true,"manifest":"m","records":"r"}),
        )
    }
}

#[test]
fn a_local_profile_backs_up_only_once_its_key_is_known() {
    let mut w = local_world();
    let before = w.write_backup();
    assert_eq!(
        before,
        Outcome::Failed(Failure::code("no_recovery_key")),
        "nobody could open it"
    );
    assert_eq!(
        w.account(json!({"event":"backupState","now":NOW})),
        Outcome::BackupState {
            recovery_known: false
        }
    );
    let made = w.account(json!({"event":"localRecoveryKey","now":NOW}));
    let key = the_key(&made);
    // Not saved until typed in again: still no backup.
    assert_eq!(
        w.write_backup(),
        Outcome::Failed(Failure::code("no_recovery_key"))
    );
    assert_eq!(
        save(&mut w, "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH"),
        Outcome::Failed(Failure::code("not_same"))
    );
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
    // No server was asked, ever.
    assert!(w.server.paths.is_empty(), "{:?}", w.server.paths);
    assert_eq!(
        w.account(json!({"event":"backupState","now":NOW})),
        Outcome::BackupState {
            recovery_known: true
        }
    );
    // The check works on this device's slot.
    assert_eq!(
        check(&mut w, &key),
        Outcome::RecoveryKeyChecked { right: true }
    );
    assert_eq!(
        check(&mut w, OLD_KEY),
        Outcome::RecoveryKeyChecked { right: false }
    );
    let Outcome::BackupWritten { .. } = w.write_backup() else {
        panic!("not written")
    };
    let manifest: Value = serde_json::from_slice(&w.files["m"]).unwrap();
    assert_eq!(manifest["format"], "ensydo-backup");
    assert_eq!(manifest["userId"], "0b9d6a8e-2f43-4c0c-9a51-6f1d2d3e4a5b");
    // The slot opens with the key shown, to this profile's master key.
    let slot: RecoverySlot = serde_json::from_value(manifest["recovery"].clone()).unwrap();
    assert_eq!(
        ensydo_kernel::keys::unwrap_recovery_slot(&slot, &key)
            .unwrap()
            .as_slice(),
        MASTER
    );
    assert!(ensydo_kernel::backup::parse_records(&w.files["r"]).is_ok());
}

/// A backup of a local profile with a list in it, and its recovery key.
fn backed_up() -> (BTreeMap<String, Vec<u8>>, String, usize) {
    let mut w = local_world();
    w.event(Event::Lists(
        ensydo_core::features::lists::Event::EnsureInbox { now: NOW },
    ));
    w.settle();
    let key = the_key(&w.account(json!({"event":"localRecoveryKey","now":NOW})));
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
    let Outcome::BackupWritten { records, .. } = w.write_backup() else {
        panic!("not written")
    };
    assert!(records > 0);
    (w.files.clone(), key, records)
}

#[test]
fn a_new_device_starts_from_a_backup_with_its_recovery_key() {
    let (files, key, n) = backed_up();
    let mut w = World::fresh(None);
    w.files = files;
    let user = "7c1e1f0a-5d1b-4f8e-8d3c-2b6a9f0e1c2d";
    let open = |w: &mut World, k: &str| {
        w.account(json!({"event":"openBackup","now":NOW,"userId":user,"manifest":"m","records":"r","recoveryKey":k}))
    };
    // A wrong key, or a file that isn't a backup: nothing is kept.
    assert_eq!(
        open(&mut w, OLD_KEY),
        Outcome::Failed(Failure::code("wrong_recovery_key"))
    );
    assert_eq!(
        open(&mut w, "not a key"),
        Outcome::Failed(Failure::code("malformed_recovery_key"))
    );
    let manifest = w.files["m"].clone();
    w.files.insert("m".into(), b"{\"format\":\"zip\"}".to_vec());
    assert_eq!(
        open(&mut w, &key),
        Outcome::Failed(Failure::code("not_a_backup"))
    );
    w.files.insert("m".into(), manifest);
    assert!(
        !w.meta.contains_key("localRecovery"),
        "nothing kept: {:?}",
        w.meta.keys()
    );
    assert_eq!(open(&mut w, &key), Outcome::BackupOpened);
    assert!(w.meta.contains_key("localRecovery"));
    // A second time on the same device: refused, the profile stays.
    assert_eq!(
        open(&mut w, &key),
        Outcome::Failed(Failure::code("already_set_up"))
    );
    w.open_engine_as(user);
    let restored = w.account(
        json!({"event":"restoreBackup","now":NOW,"manifest":"m","records":"r","recoveryKey":key}),
    );
    let Outcome::Restored { restored, .. } = restored else {
        panic!("not restored: {restored:?}")
    };
    assert_eq!(restored, n);
    // Its key is known here: the next backup can be made at once, and opens with the same key.
    assert_eq!(
        w.account(json!({"event":"backupState","now":NOW})),
        Outcome::BackupState {
            recovery_known: true
        }
    );
    assert_eq!(
        check(&mut w, &key),
        Outcome::RecoveryKeyChecked { right: true }
    );
    assert!(w.server.paths.is_empty(), "{:?}", w.server.paths);
}

#[test]
fn a_backup_of_other_keys_is_not_restored_into_this_profile() {
    let (files, key, _) = backed_up();
    let mut w = World::fresh(Some([0x11; 32]));
    w.open_engine_as("7c1e1f0a-5d1b-4f8e-8d3c-2b6a9f0e1c2d");
    w.files = files;
    assert_eq!(
        w.account(json!({"event":"restoreBackup","now":NOW,"manifest":"m","records":"r","recoveryKey":key})),
        Outcome::Failed(Failure::code("other_keys"))
    );
}

/// A task deleted for good (here and on the server) and then restored from a backup made before:
/// the server answers `purged` for it, and it comes back under a new ID (zrVb0iBW), counted as
/// restored. Restoring again makes no second one.
#[test]
fn a_restored_task_the_server_deleted_for_good_comes_back() {
    let mut w = local_world();
    w.event(Event::Lists(
        ensydo_core::features::lists::Event::EnsureInbox { now: NOW },
    ));
    w.settle();
    let inbox = w
        .records
        .values()
        .find(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
        .unwrap()
        .clone();
    let task = "5f0c2b8e-7a41-4e2d-9c3b-1d8e6f4a2b90";
    w.records.insert(
        task.into(),
        LocalRecord {
            id: task.into(),
            space_id: inbox.space_id.clone(),
            key_id: inbox.key_id.clone(),
            payload: json!({ "type": "item", "schema": 4, "t": "00000000100aadev1",
                             "fields": { "kind": "task", "title": "Plan the party", "order": "a0" } })
            .as_object()
            .cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        },
    );
    let key = the_key(&w.account(json!({"event":"localRecoveryKey","now":NOW})));
    assert_eq!(save(&mut w, &key), Outcome::RecoveryKeySaved);
    let Outcome::BackupWritten { .. } = w.write_backup() else {
        panic!("not written")
    };
    // Deleted for good: gone here, a tombstone on the server.
    w.records.remove(task);
    w.server.purged.push(task.into());
    let restore = |w: &mut World| {
        w.account(
            json!({"event":"restoreBackup","now":NOW,"manifest":"m","records":"r",
                         "recoveryKey":key,"sync":true}),
        )
    };
    for _ in 0..2 {
        let Outcome::Restored {
            restored,
            in_drafts,
            ..
        } = restore(&mut w)
        else {
            panic!("not restored")
        };
        assert_eq!((restored, in_drafts), (1, 0));
        assert!(!w.records.contains_key(task), "not under its old ID");
        let back: Vec<_> = w
            .records
            .values()
            .filter_map(|r| r.payload.as_ref()?.get("fields"))
            .filter(|f| f["title"] == "Plan the party")
            .collect();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0]["formerIds"], json!([task]));
        assert!(!w.meta.contains_key("rescued"), "none in Drafts");
    }
}
