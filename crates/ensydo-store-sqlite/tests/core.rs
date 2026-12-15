//! The core's sync engine on the SQLite store: every storage request the core asks is carried
//! out by `SqliteStore::answer`, a stub server accepts every push. What `ensydo-core`'s
//! `tests/sync.rs` checks with an in-memory store, end to end on SQLite: a write lands dirty, a
//! sync pushes it and stores it clean, and a new core over the same file finds it.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, SyncOp};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::js::Record;
use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
use ensydo_types::wire::{decode_wire, encode_wire};
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// The device's storage key (each open gets its own seed for the nonces).
fn key() -> LocalKey {
    LocalKey::from_stored("BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=").unwrap()
}

const USER: &str = "u";
const T0: i64 = 1_765_000_000_000;

fn secrets() -> Secrets {
    Secrets {
        seed: Zeroizing::new([0xa5; 32]),
        master_key: Some(Zeroizing::new([0x5c; 32])),
    }
}

/// The shell: a core, the store and the server's last seq.
struct Shell {
    core: Core,
    store: SqliteStore,
    seq: u64,
    done: Vec<(Call, Option<String>)>,
}

impl Shell {
    fn new(store: SqliteStore) -> Self {
        // Moved to keyed ids already: no rekey of the personal space here.
        store.set_meta("keyedIds", "2").unwrap();
        let mut shell = Self {
            core: Core::with_secrets(secrets()),
            store,
            seq: 0,
            done: Vec::new(),
        };
        shell.event(SyncEvent::Open {
            now: T0,
            user_id: USER.into(),
            before_merge: false,
        });
        assert_eq!(shell.done, [(Call::Open, None)]);
        shell.done.clear();
        shell
    }

    /// Sends `e` and answers everything it leads to, one request at a time, until nothing is
    /// open (the driver contract: every request with an id answered once).
    fn event(&mut self, e: SyncEvent) {
        let mut open: Vec<Request> = Vec::new();
        let first = self.core.update(Event::Sync(e));
        self.take(first, &mut open);
        while let Some(r) = open.pop() {
            let id = r.id.unwrap();
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Server(op) => self.serve(&op),
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve(id, answer).unwrap();
            self.take(next, &mut open);
        }
    }

    fn take(&mut self, requests: Vec<Request>, open: &mut Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => open.push(r),
                (None, Effect::Sync(SyncOp::Done { call, error })) => {
                    self.done.push((call.clone(), error.clone()));
                }
                (None, _) => {}
            }
        }
    }

    /// The server: an empty pull, every push accepted.
    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, body, .. } = op else {
            panic!("no file uploads here: {op:?}")
        };
        let body = match path.as_str() {
            "/sync/pull" => encode_wire(&PullResponse {
                spaces: vec![
                    serde_json::from_value(
                        json!({"id": USER, "kind": "personal", "role": "owner", "members": 1}),
                    )
                    .unwrap(),
                ],
                records: vec![],
                purged: vec![],
                cursors: Record(vec![(USER.into(), self.seq)]),
                more: false,
                epoch: Some("e1".into()),
                restart: None,
                shares: None,
                identity: None,
                trash: None,
            }),
            "/sync/push" => {
                let request: PushRequest = decode_wire(body).unwrap();
                let accepted = request
                    .records
                    .iter()
                    .map(|r| {
                        self.seq += 1;
                        Accepted {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            seq: self.seq,
                        }
                    })
                    .collect();
                encode_wire(&PushResponse {
                    accepted,
                    conflicts: vec![],
                    purged: vec![],
                    deleted_spaces: vec![],
                    refused: None,
                    full: None,
                    paused: None,
                })
            }
            _ => {
                return Answer::Failed {
                    message: format!("no {path} here"),
                };
            }
        };
        Answer::Response {
            status: 200,
            body: body.unwrap(),
        }
    }

    fn write(&mut self, id: &str, title: &str) {
        // A new task needs its order too (`parsePayload`), or the core refuses the write.
        let fields = match json!({ "title": title, "order": "a0" }) {
            Value::Object(o) => o,
            _ => Obj::new(),
        };
        self.event(SyncEvent::Write {
            now: T0,
            record: RecordRef {
                space_id: USER.into(),
                id: id.into(),
                key_id: "master".into(),
            },
            fields,
        });
    }
}

#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn the_engine_writes_and_pushes_through_sqlite() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-core-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();

    let mut shell = Shell::new(SqliteStore::open(path, key(), &Zeroizing::new([1; 32])).unwrap());
    shell.write("a", "A");
    shell.write("b", "B");
    assert_eq!(
        shell.done,
        [
            (Call::Write { id: "a".into() }, None),
            (Call::Write { id: "b".into() }, None)
        ]
    );
    let a = shell.store.get("a").unwrap().unwrap();
    assert!(a.dirty && a.rev == 1 && a.seq == 0, "{a:?}");
    assert_eq!(shell.store.dirty().unwrap().len(), 2);

    shell.event(SyncEvent::Sync { now: T0 });
    assert_eq!(shell.done.last(), Some(&(Call::Sync, None)));
    assert!(shell.store.dirty().unwrap().is_empty());
    let a = shell.store.get("a").unwrap().unwrap();
    assert!(!a.dirty && a.seq >= 1, "{a:?}");
    assert_eq!(a.payload.as_ref().unwrap()["fields"]["title"], "A");
    drop(shell);

    // The app starts again: a new core over the same file.
    let shell = Shell::new(SqliteStore::open(path, key(), &Zeroizing::new([2; 32])).unwrap());
    let b = shell.store.get("b").unwrap().unwrap();
    assert!(!b.dirty && b.seq >= 1, "{b:?}");
    assert_eq!(b.payload.as_ref().unwrap()["fields"]["title"], "B");
    drop(shell);
    std::fs::remove_dir_all(&dir).unwrap();
}
