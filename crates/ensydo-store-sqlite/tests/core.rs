//! The core's sync engine on the SQLite store: every storage request the core asks is carried
//! out by `SqliteStore::answer`, a stub server accepts every push. What `ensydo-core`'s
//! `tests/sync.rs` checks with an in-memory store, end to end on SQLite: a write lands dirty, a
//! sync pushes it and stores it clean, and a new core over the same file finds it. Files too: the
//! shell keeps a disk and the server's files in memory, so a file attached on SQLite opens again
//! in a new core over the same file.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::files::{
    Call as FilesCall, Event as FilesEvent, FileName, FileSource, FilesOp, Outcome,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::{
    Answer, Bytes, Core, Effect, Event, Request, Secrets, ServerOp, SyncOp, TransferOp,
};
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

/// The shell: a core, the store, the server's last seq, the device's files and the server's.
struct Shell {
    core: Core,
    store: SqliteStore,
    seq: u64,
    done: Vec<(Call, Option<String>)>,
    /// How the files flows ended.
    files_done: Vec<(FilesCall, Outcome)>,
    /// The device's files by the core's opaque names (the picked source, the temporaries, the
    /// kept sealed copies).
    disk: BTreeMap<String, Vec<u8>>,
    /// The files the server stores, by their URL path.
    files: BTreeMap<String, Vec<u8>>,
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
            files_done: Vec::new(),
            disk: BTreeMap::new(),
            files: BTreeMap::new(),
        };
        shell.sync_event(SyncEvent::Open {
            now: T0,
            user_id: USER.into(),
            before_merge: false,
        });
        assert_eq!(shell.done, [(Call::Open, None)]);
        shell.done.clear();
        shell
    }

    /// Sends a sync event.
    fn sync_event(&mut self, e: SyncEvent) {
        self.event(Event::Sync(e));
    }

    /// Sends `e` and answers everything it leads to, one request at a time, until nothing is
    /// open (the driver contract: every request with an id answered once).
    fn event(&mut self, e: Event) {
        let mut open: Vec<Request> = Vec::new();
        let first = self.core.update(e);
        self.take(first, &mut open);
        while let Some(r) = open.pop() {
            let id = r.id.unwrap();
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Server(op) => self.serve(&op),
                Effect::Transfer(op) => self.transfer(op),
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
                (None, Effect::Files(FilesOp::Done { call, result })) => {
                    self.files_done.push((call.clone(), result.clone()));
                }
                (None, _) => {}
            }
        }
    }

    /// The device's disk and the server's files: what the native shell's streams do. A read
    /// returns what is there (none at the end), an upload stores the body under its path, a
    /// download writes it into the file, and a kept file moves to `"<id>.kept"`.
    fn transfer(&mut self, op: TransferOp) -> Answer {
        match op {
            TransferOp::Read { file, offset, len } => {
                let Some(data) = self.disk.get(&file) else {
                    return Answer::Failed {
                        message: "no such file".into(),
                    };
                };
                let start = usize::try_from(offset).unwrap().min(data.len());
                let end = (start + usize::try_from(len).unwrap()).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data.get(start..end).unwrap_or_default().to_vec()),
                }
            }
            TransferOp::Append { file, bytes } => {
                self.disk
                    .entry(file)
                    .or_default()
                    .extend_from_slice(&bytes.0);
                Answer::Done
            }
            TransferOp::Discard { file } => {
                self.disk.remove(&file);
                Answer::Done
            }
            TransferOp::Keep { file, id } => {
                if let Some(data) = self.disk.remove(&file) {
                    self.disk.insert(format!("{id}.kept"), data);
                }
                Answer::Done
            }
            // A local profile's stored files (the core's files `local`).
            TransferOp::Store { file, to } => match self.disk.remove(&file) {
                Some(data) => {
                    self.disk.insert(to, data);
                    Answer::Done
                }
                None => Answer::Failed {
                    message: "no such file".into(),
                },
            },
            TransferOp::Copy { file, to } => match self.disk.get(&file).cloned() {
                Some(data) => {
                    self.disk.insert(to, data);
                    Answer::Done
                }
                None => Answer::Failed {
                    message: "no such file".into(),
                },
            },
            TransferOp::Upload { file, path, .. } => {
                let Some(body) = self.disk.get(&file).cloned() else {
                    return Answer::FileFailed {
                        message: "no such file".into(),
                    };
                };
                self.files
                    .insert(path.split('?').next().unwrap().to_owned(), body);
                Answer::Response {
                    status: 200,
                    body: Vec::new(),
                }
            }
            TransferOp::Download { path, file, .. } => {
                let Some(data) = self.files.get(path.split('?').next().unwrap()) else {
                    return Answer::Response {
                        status: 404,
                        body: Vec::new(),
                    };
                };
                self.disk.insert(file, data.clone());
                Answer::Response {
                    status: 200,
                    body: Vec::new(),
                }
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
                pushed: Vec::new(),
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
        self.sync_event(SyncEvent::Write {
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

    shell.sync_event(SyncEvent::Sync { now: T0 });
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

#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn a_file_attached_on_sqlite_opens_again_after_a_restart() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-files-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();

    let mut shell = Shell::new(SqliteStore::open(path, key(), &Zeroizing::new([1; 32])).unwrap());
    shell.write("a", "A");
    let bytes: Vec<u8> = (0..=255u8).cycle().take(3000).collect();
    shell.disk.insert("src".into(), bytes.clone());
    shell.event(Event::Files(FilesEvent::Attach {
        now: T0,
        item: "a".into(),
        transfer: "t1".into(),
        source: FileSource("src".into()),
        size: bytes.len() as u64,
        name: FileName("gate.txt".into()),
        kind: String::new(),
        added_at: None,
        once: false,
    }));
    let [(FilesCall::Attach { .. }, Outcome::Attached { id })] = &shell.files_done[..] else {
        panic!("not attached: {:?}", shell.files_done)
    };
    let id = id.clone();
    assert_eq!(shell.files.len(), 1);
    assert!(shell.disk.contains_key(&format!("{id}.kept")));
    let (files, disk) = (shell.files.clone(), shell.disk.clone());
    drop(shell);

    // The app starts again: a new core over the same file, the same disk and server files.
    let mut shell = Shell::new(SqliteStore::open(path, key(), &Zeroizing::new([2; 32])).unwrap());
    (shell.files, shell.disk) = (files, disk);
    shell.event(Event::Files(FilesEvent::Open {
        now: T0,
        item: "a".into(),
        id: id.clone(),
        transfer: "t2".into(),
    }));
    let [(FilesCall::Open { .. }, Outcome::Opened { file, size, .. })] = &shell.files_done[..]
    else {
        panic!("not opened: {:?}", shell.files_done)
    };
    assert_eq!(*size, bytes.len() as u64);
    assert_eq!(shell.disk[file], bytes);
    assert!(shell.disk.contains_key(&format!("{id}.kept")));
    drop(shell);
    std::fs::remove_dir_all(&dir).unwrap();
}
