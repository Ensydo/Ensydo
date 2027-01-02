//! The files feature without a server: its JSON shapes, and the flows against a scripted one
//! (an in-memory store and disk, the test's own answers to the upload and download requests).
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::api::Failure;
use ensydo_core::features::files::{
    Call, Event as FilesEvent, FileName, FileSource, FileText, FilesOp, MovedTask, Outcome,
    failure_of,
};
use ensydo_core::features::sync::host::Expects;
use ensydo_core::features::sync::{Call as SyncCall, Event as SyncEvent};
use ensydo_core::{
    Answer, Bytes, Core, Effect, Event, Request, RequestId, Secrets, ServerOp, StorageOp, SyncOp,
    TransferOp,
};
use ensydo_kernel::files::decrypt_file;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::engine::{EngineError, RecordRef};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::{Method, TransportError};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const USER: &str = "u";
const TASK: &str = "00000000-0000-4000-8000-000000000001";
const T0: i64 = 1_765_000_000_000;

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

const READ_MAX: usize = 1 << 20;
const SEALED_READ_MAX: usize = 16 * (65_536 + 17);
const SRC: &str = "src";
const T1: &str = "t1";

/// What the core asked of the disk, without the bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Seen {
    Read(String, u64, u32),
    Append(String, usize),
    Discard(String),
    Upload(String),
    Download(String),
}

/// The shell: a store, a disk, and the requests the test hasn't answered yet.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    disk: BTreeMap<String, Vec<u8>>,
    /// What the server holds, by path.
    server: BTreeMap<String, Vec<u8>>,
    /// The sealed files of the upload tries, as they were sent.
    uploads: Vec<Vec<u8>>,
    seen: Vec<Seen>,
    /// Answer the disk's requests at once.
    auto_disk: bool,
    /// Reads return at most this many bytes, and varying ones from a fixed seed (a stream's
    /// short reads); `None`: as many as asked.
    short: Option<usize>,
    rng: u64,
    open: Vec<Request>,
    files: Vec<(Call, Outcome)>,
    progress: Vec<(String, u64, u64)>,
    sync_done: Vec<(SyncCall, Option<String>)>,
    /// How many times a push was asked for.
    pushes: usize,
    /// Every payload written for the task, in order.
    #[cfg(feature = "screens")]
    written: Vec<Value>,
    now: i64,
    /// The store fails writing this meta key (a write that fails after its records are in).
    failing_meta: Option<&'static str>,
}

impl World {
    fn closed() -> Self {
        Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            records: BTreeMap::new(),
            meta: BTreeMap::from([("keyedIds".into(), "2".into())]),
            disk: BTreeMap::new(),
            server: BTreeMap::new(),
            uploads: Vec::new(),
            seen: Vec::new(),
            auto_disk: true,
            short: None,
            rng: 0x2545_f491_4f6c_dd1d,
            open: Vec::new(),
            files: Vec::new(),
            progress: Vec::new(),
            sync_done: Vec::new(),
            pushes: 0,
            #[cfg(feature = "screens")]
            written: Vec::new(),
            now: T0,
            failing_meta: None,
        }
    }

    /// An open engine with a task stored.
    fn with_task() -> Self {
        let mut w = Self::closed();
        w.sync_event(SyncEvent::Open {
            now: T0,
            user_id: USER.into(),
            before_merge: false,
        });
        w.sync_event(SyncEvent::Write {
            now: T0,
            record: RecordRef {
                space_id: USER.into(),
                id: TASK.into(),
                key_id: "master".into(),
            },
            fields: obj(json!({ "title": "x", "order": "a0" })),
        });
        assert_eq!(w.sync_done.len(), 2, "{:?}", w.sync_done);
        assert!(w.sync_done.iter().all(|(_, e)| e.is_none()));
        w
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Files(FilesOp::Done { call, result })) => {
                    self.files.push((call.clone(), result.clone()));
                }
                (
                    None,
                    Effect::Files(FilesOp::Progress {
                        transfer,
                        done,
                        total,
                    }),
                ) => {
                    self.progress.push((transfer.clone(), *done, *total));
                }
                (None, Effect::Sync(SyncOp::Done { call, error })) => {
                    self.sync_done.push((call.clone(), error.clone()));
                }
                (None, Effect::Sync(SyncOp::PushSoon)) => self.pushes += 1,
                (None, _) => {}
            }
        }
    }

    fn sync_event(&mut self, e: SyncEvent) {
        let requests = self.core.update(Event::Sync(e));
        self.take(requests);
        self.settle();
    }

    fn files_event(&mut self, e: FilesEvent) {
        let requests = self.core.update(Event::Files(e));
        self.take(requests);
        self.settle();
    }

    /// Answers the store's requests and (with `auto_disk`) the disk's, until the open ones are
    /// the server's, a wait, or the test's to answer.
    fn settle(&mut self) {
        loop {
            let auto = self.auto_disk;
            let Some(at) = self.open.iter().position(|r| match &r.effect {
                Effect::Storage(_) => true,
                Effect::Transfer(
                    TransferOp::Read { .. }
                    | TransferOp::Append { .. }
                    | TransferOp::Discard { .. }
                    | TransferOp::Keep { .. },
                ) => auto,
                #[cfg(feature = "screens")]
                Effect::Transfer(TransferOp::Store { .. } | TransferOp::Copy { .. }) => auto,
                _ => false,
            }) else {
                return;
            };
            let r = self.open.remove(at);
            let answer = self.answer_of(&r.effect);
            self.feed(r.id.unwrap(), answer);
        }
    }

    /// The store's or the disk's answer.
    fn answer_of(&mut self, effect: &Effect) -> Answer {
        match effect {
            Effect::Storage(op) => self.store(op),
            Effect::Transfer(op) => self.disk(op),
            other => panic!("not the store's or the disk's: {other:?}"),
        }
    }

    fn disk(&mut self, op: &TransferOp) -> Answer {
        match op {
            TransferOp::Read { file, offset, len } => {
                self.seen.push(Seen::Read(file.clone(), *offset, *len));
                let mut len = usize::try_from(*len).unwrap();
                if let Some(cap) = self.short {
                    self.rng = self
                        .rng
                        .wrapping_mul(6_364_136_223_846_793_005)
                        .wrapping_add(1_442_695_040_888_963_407);
                    let pick = 1 + usize::try_from(self.rng >> 33).unwrap() % cap;
                    len = len.min(pick);
                }
                let Some(data) = self.disk.get(file) else {
                    return Answer::Failed {
                        message: "no such file".into(),
                    };
                };
                let start = usize::try_from(*offset).unwrap().min(data.len());
                let end = (start + len).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data[start..end].to_vec()),
                }
            }
            TransferOp::Append { file, bytes } => {
                self.seen.push(Seen::Append(file.clone(), bytes.0.len()));
                self.disk
                    .entry(file.clone())
                    .or_default()
                    .extend_from_slice(&bytes.0);
                Answer::Done
            }
            TransferOp::Discard { file } => {
                self.seen.push(Seen::Discard(file.clone()));
                self.disk.remove(file);
                Answer::Done
            }
            TransferOp::Keep { file, id } => {
                if let Some(data) = self.disk.remove(file) {
                    self.disk.insert(format!("{id}.kept"), data);
                }
                Answer::Done
            }
            #[cfg(feature = "screens")]
            TransferOp::Store { file, to } => match self.disk.remove(file) {
                Some(data) => {
                    self.disk.insert(to.clone(), data);
                    Answer::Done
                }
                None => Answer::Failed {
                    message: "no such file".into(),
                },
            },
            #[cfg(feature = "screens")]
            TransferOp::Copy { file, to } => match self.disk.get(file).cloned() {
                Some(data) => {
                    self.disk.insert(to.clone(), data);
                    Answer::Done
                }
                None => Answer::Failed {
                    message: "no such file".into(),
                },
            },
            other => panic!("not the disk's: {other:?}"),
        }
    }

    /// Answers the next open disk request by hand (for a test that goes step by step).
    fn step(&mut self) {
        let at = self
            .open
            .iter()
            .position(|r| matches!(r.effect, Effect::Transfer(_)))
            .unwrap();
        let r = self.open.remove(at);
        let answer = self.answer_of(&r.effect);
        self.feed(r.id.unwrap(), answer);
    }

    fn feed(&mut self, id: RequestId, answer: Answer) {
        let requests = self.core.resolve_at(id, self.now, answer).unwrap();
        self.take(requests);
    }

    fn answer(&mut self, id: RequestId, answer: Answer) {
        self.feed(id, answer);
        self.settle();
    }

    /// The one open request is the stored file's DELETE: answered 204.
    fn expect_delete(&mut self) {
        let r = self.next();
        let Effect::Server(ServerOp::Fetch { method, path, .. }) = &r.effect else {
            panic!("not a delete: {:?}", r.effect)
        };
        assert_eq!(*method, Method::Delete);
        assert!(
            path.starts_with(&format!("/spaces/{USER}/files/")),
            "{path}"
        );
        self.answer(
            r.id.unwrap(),
            Answer::Response {
                status: 204,
                body: vec![],
            },
        );
    }

    /// The one open request, taken out.
    fn next(&mut self) -> Request {
        assert_eq!(self.open.len(), 1, "one open request: {:?}", self.open);
        self.open.remove(0)
    }

    /// The open request, which must be an upload try; answers it with `status` and `body`. A
    /// 2xx stores the file on the server.
    fn upload(&mut self, status: u16, body: &[u8]) {
        self.upload_to(USER, status, body);
    }

    /// [`Self::upload`] to list `space`.
    fn upload_to(&mut self, space: &str, status: u16, body: &[u8]) {
        let r = self.next();
        let Effect::Transfer(TransferOp::Upload {
            file,
            method,
            path,
            headers,
        }) = &r.effect
        else {
            panic!("not an upload: {:?}", r.effect)
        };
        assert_eq!(*method, Method::Put);
        assert!(
            path.starts_with(&format!("/spaces/{space}/files/")),
            "{path}"
        );
        assert!(headers.iter().any(|(k, _)| k == "content-type"));
        self.seen.push(Seen::Upload(file.clone()));
        let sent = self.disk[file].clone();
        if (200..300).contains(&status) {
            self.server
                .insert(path.split('?').next().unwrap().to_owned(), sent.clone());
        }
        self.uploads.push(sent);
        self.answer(
            r.id.unwrap(),
            Answer::Response {
                status,
                body: body.to_vec(),
            },
        );
    }

    /// The open request, which must be the server's `files/missing`; answers that `missing` (of
    /// this user's space) are.
    fn expect_missing(&mut self, missing: &[&str]) {
        let r = self.next();
        let Effect::Server(ServerOp::Fetch { method, path, .. }) = &r.effect else {
            panic!("not files/missing: {:?}", r.effect)
        };
        assert_eq!(*method, Method::Post);
        assert_eq!(path, "/files/missing");
        let missing: Vec<Value> = missing
            .iter()
            .map(|id| json!({ "space": USER, "id": id }))
            .collect();
        self.answer(
            r.id.unwrap(),
            Answer::Response {
                status: 200,
                body: serde_json::to_vec(&json!({ "missing": missing })).unwrap(),
            },
        );
    }

    fn restore_files(&mut self) {
        self.files_event(FilesEvent::RestoreFiles {
            now: self.now,
            transfer: T1.into(),
        });
    }

    fn after_restart(&self) -> bool {
        self.meta.get("filesAfterRestart").map(String::as_str) == Some("1")
    }

    /// The open request, which must be a download; answers it with `status` (a 2xx writes what
    /// the server holds for the path, or `served`, into the file).
    fn download(&mut self, status: u16, body: &[u8], served: Option<Vec<u8>>) {
        let r = self.next();
        let Effect::Transfer(TransferOp::Download { path, file, .. }) = &r.effect else {
            panic!("not a download: {:?}", r.effect)
        };
        self.seen.push(Seen::Download(file.clone()));
        let body = if (200..300).contains(&status) {
            let data = served.unwrap_or_else(|| self.server[path].clone());
            self.disk.insert(file.clone(), data);
            Vec::new()
        } else {
            body.to_vec()
        };
        self.answer(r.id.unwrap(), Answer::Response { status, body });
    }

    /// The open request, which must be a wait of `ms`; answers it.
    fn wait(&mut self, ms: u64) {
        let r = self.next();
        assert_eq!(r.effect, Effect::Server(ServerOp::Wait { ms }));
        self.now += i64::try_from(ms).unwrap();
        self.answer(r.id.unwrap(), Answer::Done);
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
                for row in rows {
                    #[cfg(feature = "screens")]
                    if row.record.id == TASK {
                        self.written.push(json!(row.record.payload));
                    }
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
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, .. } if self.failing_meta == Some(key.as_str()) => {
                Answer::Failed {
                    message: "disk full".into(),
                }
            }
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf { key, value, .. } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::Clear => Answer::Done,
            StorageOp::Calendars => Answer::Calendars { calendars: vec![] },
            StorageOp::PutCalendar { .. }
            | StorageOp::TouchCalendar { .. }
            | StorageOp::RemoveCalendars { .. } => Answer::Done,
        }
    }

    /// Attaches `data` as the file `src`, as transfer `t1`.
    fn attach(&mut self, data: &[u8]) {
        self.disk.insert(SRC.into(), data.to_vec());
        self.attach_as(T1);
    }

    fn attach_as(&mut self, transfer: &str) {
        let size = self.disk.get(SRC).map_or(0, Vec::len) as u64;
        self.files_event(FilesEvent::Attach {
            now: self.now,
            item: TASK.into(),
            transfer: transfer.into(),
            source: FileSource(SRC.into()),
            size,
            name: FileName("gate.txt".into()),
            kind: String::new(),
            added_at: None,
            once: false,
        });
    }

    fn open_file(&mut self, id: &str, transfer: &str) {
        self.files_event(FilesEvent::Open {
            now: self.now,
            item: TASK.into(),
            id: id.into(),
            transfer: transfer.into(),
        });
    }

    fn cancel(&mut self, transfer: &str) {
        self.files_event(FilesEvent::Cancel {
            now: self.now,
            transfer: transfer.into(),
        });
    }

    /// The outcome of the one attach.
    fn outcome(&self) -> &Outcome {
        assert_eq!(self.files.len(), 1, "one Done: {:?}", self.files);
        assert!(
            matches!(self.files[0].0, Call::Attach { .. }),
            "{:?}",
            self.files
        );
        &self.files[0].1
    }

    /// The outcome of the transfer's flow (a cancel's own `Done` aside).
    fn flow_outcome(&self) -> &Outcome {
        let flows: Vec<_> = self
            .files
            .iter()
            .filter(|(c, _)| !matches!(c, Call::Cancel { .. }))
            .collect();
        assert_eq!(flows.len(), 1, "one flow Done: {:?}", self.files);
        &flows[0].1
    }

    /// The temporary files still on the disk.
    fn temps(&self) -> Vec<&String> {
        self.disk
            .keys()
            .filter(|k| k.ends_with(".sealed") || k.ends_with(".plain"))
            .collect()
    }

    fn entry(&self, id: &str) -> &Value {
        &self.records[TASK].payload.as_ref().unwrap()["fields"]["attachments"][id]["fields"]
    }

    /// Reads and appends respect the bounds.
    fn assert_bounded(&self) {
        for seen in &self.seen {
            match seen {
                Seen::Read(f, _, len) if f == SRC => assert!(*len as usize <= READ_MAX),
                Seen::Read(_, _, len) => assert!(*len as usize <= SEALED_READ_MAX),
                Seen::Append(_, n) => assert!(*n <= READ_MAX + 17 * 16, "{n}"),
                _ => {}
            }
        }
    }
}

/// Bytes that don't repeat within a chunk.
fn bytes(n: usize) -> Vec<u8> {
    (0..n)
        .map(|i| u8::try_from((i * 31 + i / 251) % 256).unwrap())
        .collect()
}

fn failed(outcome: &Outcome) -> &Failure {
    match outcome {
        Outcome::Failed(f) => f,
        other => panic!("not failed: {other:?}"),
    }
}

fn attached(w: &World) -> String {
    match w.flow_outcome() {
        Outcome::Attached { id } => id.clone(),
        other => panic!("not attached: {other:?}"),
    }
}

#[test]
fn json_shapes() {
    let event: Event = serde_json::from_value(json!({
        "feature": "files", "event": "attach", "now": 5, "item": "t", "transfer": "x",
        "source": "doc-1", "size": 3, "name": "a.txt"
    }))
    .unwrap();
    assert_eq!(
        event,
        Event::Files(FilesEvent::Attach {
            now: 5,
            item: "t".into(),
            transfer: "x".into(),
            source: FileSource("doc-1".into()),
            size: 3,
            name: FileName("a.txt".into()),
            kind: String::new(),
            added_at: None,
            once: false,
        })
    );
    assert!(!format!("{event:?}").contains("a.txt"), "{event:?}");
    assert!(!format!("{event:?}").contains("doc-1"), "{event:?}");
    let cancel: Event =
        serde_json::from_value(json!({"feature":"files","event":"cancel","now":1,"transfer":"x"}))
            .unwrap();
    assert!(matches!(cancel, Event::Files(FilesEvent::Cancel { transfer, .. }) if transfer == "x"));
    let moved: Event = serde_json::from_value(
        json!({"feature":"files","event":"moveItem","now":1,"item":"t","toList":"l"}),
    )
    .unwrap();
    assert!(matches!(moved, Event::Files(FilesEvent::MoveItem { to_list, .. }) if to_list == "l"));
    let under: Event = serde_json::from_value(json!({"feature":"files","event":"moveItem","now":1,
        "item":"t","toList":"l","parent":"p","members":["u"]}))
    .unwrap();
    assert!(
        matches!(under, Event::Files(FilesEvent::MoveItem { parent: Some(p), members: Some(m), .. })
        if p == "p" && m == ["u"])
    );
    let moved = Outcome::Moved {
        id: "t2".into(),
        moved: vec![MovedTask {
            from: "t".into(),
            to: "t2".into(),
        }],
    };
    assert_eq!(
        serde_json::to_value(&moved).unwrap(),
        json!({"outcome":"moved","id":"t2","moved":[{"from":"t","to":"t2"}]})
    );
    assert_eq!(
        serde_json::from_value::<Outcome>(json!({"outcome":"moved","id":"t2"})).unwrap(),
        Outcome::Moved {
            id: "t2".into(),
            moved: vec![]
        }
    );

    let done = FilesOp::Done {
        call: Call::Open {
            item: "t".into(),
            id: "a".into(),
            transfer: "x".into(),
        },
        result: Outcome::Opened {
            file: "x.plain".into(),
            name: FileName("a.txt".into()),
            kind: "text/plain".into(),
            size: 9,
        },
    };
    let value = serde_json::to_value(&done).unwrap();
    assert_eq!(
        value,
        json!({"op":"done","call":{"call":"open","item":"t","id":"a","transfer":"x"},
               "result":{"outcome":"opened","file":"x.plain","name":"a.txt","kind":"text/plain","size":9}})
    );
    assert_eq!(serde_json::from_value::<FilesOp>(value).unwrap(), done);
    let progress = FilesOp::Progress {
        transfer: "x".into(),
        done: 1,
        total: 10,
    };
    assert_eq!(
        serde_json::to_value(&progress).unwrap(),
        json!({"op":"progress","transfer":"x","done":1,"total":10})
    );
    assert_eq!(
        serde_json::to_value(Outcome::Cancelled).unwrap(),
        json!({"outcome":"cancelled"})
    );

    let failed = FilesOp::Done {
        call: Call::Tidy,
        result: Outcome::Failed(Failure::code("quota")),
    };
    assert_eq!(
        serde_json::to_value(&failed).unwrap(),
        json!({"op":"done","call":{"call":"tidy"},"result":{"outcome":"failed","code":"quota"}})
    );
    assert_eq!(
        serde_json::to_value(Effect::Server(ServerOp::Wait { ms: 1000 })).unwrap(),
        json!({"effect":"server","op":"wait","ms":1000})
    );
}

#[test]
fn transfer_ops_json_shapes_and_debug() {
    let read = Effect::Transfer(TransferOp::Read {
        file: "f".into(),
        offset: 5,
        len: 7,
    });
    let value = serde_json::to_value(&read).unwrap();
    assert_eq!(
        value,
        json!({"effect":"transfer","op":"read","file":"f","offset":5,"len":7})
    );
    assert_eq!(serde_json::from_value::<Effect>(value).unwrap(), read);
    let append = Effect::Transfer(TransferOp::Append {
        file: "f".into(),
        bytes: Bytes(b"secret".to_vec()),
    });
    let upload = Effect::Transfer(TransferOp::Upload {
        file: "f".into(),
        method: Method::Put,
        path: "/p".into(),
        headers: vec![("a".into(), "b".into())],
    });
    assert_eq!(
        serde_json::to_value(&upload).unwrap(),
        json!({"effect":"transfer","op":"upload","file":"f","method":"PUT","path":"/p","headers":[["a","b"]]})
    );
    let chunk = Answer::Chunk {
        bytes: Bytes(b"secret".to_vec()),
    };
    assert_eq!(
        serde_json::to_value(&chunk).unwrap(),
        json!({"answer":"chunk","bytes":b"secret".to_vec()})
    );
    let shown = format!("{append:?} {chunk:?}");
    assert!(
        !shown.contains("secret") && !shown.contains("115"),
        "{shown}"
    );
}

#[test]
fn an_engine_that_isnt_open_fails_with_not_open() {
    let mut w = World::closed();
    w.attach(b"x");
    assert_eq!(failed(w.outcome()), &Failure::code("not_open"));
    assert!(w.open.is_empty());
    assert!(w.temps().is_empty());
}

#[test]
fn a_small_file_is_sealed_uploaded_recorded_and_the_temporary_discarded() {
    let mut w = World::with_task();
    w.attach(b"the code for the gate is 4711");
    w.upload(200, b"");
    assert!(w.open.is_empty(), "{:?}", w.open);
    let id = attached(&w);
    let entry = w.entry(&id);
    assert_eq!(entry["name"], "gate.txt");
    assert_eq!(entry["type"], "text/plain");
    assert_eq!(entry["size"], 29);
    let key = entry["key"].as_str().unwrap();
    assert_eq!(
        decrypt_file(&w.uploads[0], key).unwrap(),
        b"the code for the gate is 4711"
    );
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    assert!(w.seen.contains(&Seen::Discard("t1.sealed".into())));
    // The source is the shell's: the core never deletes it.
    assert!(w.disk.contains_key(SRC));
}

#[cfg(feature = "screens")]
#[test]
fn a_shown_card_follows_its_files_and_each_change_is_pushed() {
    use ensydo_core::screens::{self, Language, Screen, ScreenKey};
    let mut w = World::with_task();
    let key = ScreenKey::Task { id: TASK.into() };
    for e in [
        screens::Event::Start {
            now: T0,
            zone: "Europe/Berlin".into(),
            me: Some(USER.into()),
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_starts_on: None,
            server: None,
            email: None,
        },
        screens::Event::Show { key: key.clone() },
    ] {
        let requests = w.core.update(Event::Screens(e));
        w.take(requests);
        w.settle();
    }
    let files = |w: &World| match w.core.screen(&key) {
        Some(Screen::Task(card)) => card.attachments.len(),
        other => panic!("{other:?}"),
    };
    assert_eq!(files(&w), 0);
    let before = w.pushes;
    w.attach(b"the code for the gate is 4711");
    w.upload(200, b"");
    let id = attached(&w);
    assert_eq!((files(&w), w.pushes), (1, before + 1));
    let item = TASK.to_owned();
    w.files_event(FilesEvent::Remove {
        now: T0,
        item: item.clone(),
        id: id.clone(),
    });
    assert_eq!((files(&w), w.pushes), (0, before + 2));
    w.files_event(FilesEvent::Restore { now: T0, item, id });
    assert_eq!((files(&w), w.pushes), (1, before + 3));
    // One that wrote nothing asks for no push.
    w.files_event(FilesEvent::Cancel {
        now: T0,
        transfer: "none".into(),
    });
    assert_eq!(w.pushes, before + 3);
}

#[test]
fn a_moved_tasks_old_and_new_ids_were_written() {
    let pair = |from: &str, to: &str| MovedTask {
        from: from.into(),
        to: to.into(),
    };
    let done = |result| FilesOp::Done {
        call: Call::MoveItem { item: "a".into() },
        result,
    };
    let moved = Outcome::Moved {
        id: "b".into(),
        moved: vec![pair("a", "b"), pair("s", "t")],
    };
    assert_eq!(done(moved).wrote(), ["a", "b", "s", "t"]);
    let failed = Outcome::Failed(Failure::code("not_open"));
    assert!(done(failed).wrote().is_empty());
}

#[test]
fn an_added_at_given_to_attach_is_the_entrys_and_the_cards() {
    // An edited picture takes the replaced one's `addedAt` (`edit-attached.ts`), so it keeps its place.
    const AT: &str = "2026-01-02T03:04:05.006Z";
    let mut w = World::with_task();
    w.disk.insert(SRC.into(), b"pixels".to_vec());
    w.files_event(FilesEvent::Attach {
        now: w.now,
        item: TASK.into(),
        transfer: T1.into(),
        source: FileSource(SRC.into()),
        size: 6,
        name: FileName("edited.png".into()),
        kind: "image/png".into(),
        added_at: Some(AT.into()),
        once: false,
    });
    w.upload(200, b"");
    let id = attached(&w);
    assert_eq!(w.entry(&id)["addedAt"], AT);
    #[cfg(feature = "screens")]
    {
        use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
        let records: Vec<_> = w
            .records
            .values()
            .map(|r| Record {
                id: r.id.clone(),
                space_id: r.space_id.clone(),
                payload: r.payload.clone(),
            })
            .collect();
        let watched = indexmap::IndexMap::new();
        let view = project(
            records,
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some(USER),
                watched: &watched,
                owners: &ListOwners::default(),
            },
        );
        let cx = ensydo_core::screens::Cx {
            now: 1_781_000_000_000.0,
            today: "2026-12-15".into(),
            tz: ensydo_core::screens::zone::Tz::named("Europe/Berlin"),
            me: Some(USER.into()),
            inbox_name: "Inbox".into(),
            language: ensydo_core::screens::Language::default(),
            week_start: 1,
            email: None,
            people: std::sync::Arc::default(),
            emails: std::sync::Arc::default(),
        };
        let card = ensydo_core::screens::task::build(&view, &cx, TASK).unwrap();
        assert_eq!(card.attachments.len(), 1);
        assert_eq!(card.attachments[0].id, id);
        assert_eq!(card.attachments[0].added_at.as_deref(), Some(AT));
    }
}

/// An import's picture that's here already, as the app ended before it was told (qBqE1nsP).
#[test]
fn an_imports_file_goes_on_its_note_once() {
    const AT: &str = "2020-09-13T12:26:40.001Z";
    let mut w = World::with_task();
    w.disk.insert(SRC.into(), b"pixels".to_vec());
    let event = |now: i64, transfer: &str, once: bool| FilesEvent::Attach {
        now,
        item: TASK.into(),
        transfer: transfer.into(),
        source: FileSource(SRC.into()),
        size: 6,
        name: FileName("1.png".into()),
        kind: "image/png".into(),
        added_at: Some(AT.into()),
        once,
    };
    w.files_event(event(w.now, T1, true));
    w.upload(200, b"");
    let id = attached(&w);
    let before = w.records.clone();
    w.files.clear();
    w.files_event(event(w.now, "again", true));
    assert_eq!(attached(&w), id);
    assert_eq!((&w.records, w.uploads.len()), (&before, 1));
}

#[test]
fn files_of_every_awkward_size_seal_to_what_the_web_opens() {
    let sizes = [
        0,
        1,
        65_535,
        65_536,
        65_537,
        READ_MAX - 1,
        READ_MAX,
        READ_MAX + 1,
        2 * READ_MAX,
        2 * READ_MAX + 65_536,
        3 * READ_MAX + 5,
    ];
    for size in sizes {
        let mut w = World::with_task();
        let data = bytes(size);
        w.attach(&data);
        w.upload(200, b"");
        let id = attached(&w);
        let entry = w.entry(&id);
        assert_eq!(entry["size"], size, "size {size}");
        let key = entry["key"].as_str().unwrap();
        assert!(
            decrypt_file(&w.uploads[0], key).unwrap() == data,
            "size {size}"
        );
        assert_eq!(
            w.uploads[0].len(),
            24 + size + size.div_ceil(65_536).max(1) * 17,
            "size {size}"
        );
        w.assert_bounded();
        assert!(w.temps().is_empty(), "size {size}");
    }
}

#[test]
fn memory_stays_bounded_and_progress_comes_in_tenths() {
    let mut w = World::with_task();
    let data = bytes(5 * READ_MAX + 123);
    w.attach(&data);
    w.upload(200, b"");
    w.assert_bounded();
    // The source was read in 1 MiB pieces, in order, to its end.
    let reads: Vec<_> = w
        .seen
        .iter()
        .filter_map(|s| match s {
            Seen::Read(f, offset, len) if f == SRC => Some((*offset, *len)),
            _ => None,
        })
        .collect();
    // Five full reads, the rest, and the read of 0 bytes that ends it.
    assert_eq!(reads.len(), 7, "{reads:?}");
    assert!(reads.iter().all(|(_, len)| *len as usize == READ_MAX));
    assert!(w.progress.len() <= 11, "{:?}", w.progress);
    assert!(!w.progress.is_empty());
    assert!(
        w.progress
            .iter()
            .all(|(t, _, total)| t == "t1" && *total == data.len() as u64)
    );
    assert!(w.progress.windows(2).all(|p| p[0].1 < p[1].1));
    assert_eq!(w.progress.last().unwrap().1, data.len() as u64);
}

#[test]
fn a_transient_failure_waits_and_sends_the_same_file_again_without_reading_the_source() {
    let mut w = World::with_task();
    w.attach(b"the code for the gate is 4711");
    let reads = w
        .seen
        .iter()
        .filter(|s| matches!(s, Seen::Read(f, ..) if f == SRC))
        .count();
    w.upload(502, b"");
    w.wait(1_000);
    w.upload(502, b"");
    w.wait(4_000);
    w.upload(200, b"");
    assert!(w.open.is_empty(), "{:?}", w.open);
    attached(&w);
    assert_eq!(
        w.seen
            .iter()
            .filter(|s| matches!(s, Seen::Read(f, ..) if f == SRC))
            .count(),
        reads
    );
    assert_eq!(w.uploads.len(), 3);
    assert!(w.uploads.iter().all(|u| *u == w.uploads[0]));
    assert!(w.temps().is_empty());
}

#[test]
fn a_dead_connection_spends_its_waits_and_is_unreachable() {
    let mut w = World::with_task();
    w.attach(b"x");
    for ms in [1_000, 4_000, 15_000] {
        let r = w.next();
        assert!(matches!(
            r.effect,
            Effect::Transfer(TransferOp::Upload { .. })
        ));
        w.answer(
            r.id.unwrap(),
            Answer::Failed {
                message: "offline".into(),
            },
        );
        w.wait(ms);
    }
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    assert!(w.open.is_empty());
    assert_eq!(failed(w.outcome()), &Failure::code("unreachable"));
    assert!(w.temps().is_empty());
    // The next upload gets one try for a minute (`UPLOAD_PAUSE`).
    w.files.clear();
    w.attach(b"y");
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    assert!(w.open.is_empty(), "no wait: {:?}", w.open);
    assert_eq!(failed(w.outcome()), &Failure::code("unreachable"));
    // After the pause (by the bridge time of the answers) uploads retry again.
    w.files.clear();
    w.now += 61_000;
    w.attach(b"z");
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Response {
            status: 502,
            body: vec![],
        },
    );
    w.wait(1_000);
}

#[test]
fn a_refusal_is_final() {
    let cases: [(u16, &[u8], &str); 5] = [
        (413, br#"{"error":"quota"}"#, "quota"),
        (413, br#"{"error":"too_large"}"#, "too_large"),
        (413, br#"{"error":"too_many_files"}"#, "too_many_files"),
        (402, br#"{"error":"payment"}"#, "sync_paused"),
        (403, b"", "no_access"),
    ];
    for (status, body, code) in cases {
        let mut w = World::with_task();
        w.attach(b"x");
        w.upload(status, body);
        assert!(w.open.is_empty(), "{status}: no retry: {:?}", w.open);
        let f = failed(w.outcome());
        assert_eq!((f.code.as_str(), f.status), (code, Some(status)));
        // Nothing was recorded, nothing is left on the disk.
        let attachments = &w.records[TASK].payload.as_ref().unwrap()["fields"]["attachments"];
        assert!(attachments.is_null(), "{attachments}");
        assert!(w.temps().is_empty(), "{:?}", w.temps());
    }
}

#[test]
fn a_conflict_after_a_retry_counts_as_stored() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.upload(502, b"");
    w.wait(1_000);
    w.upload(409, br#"{"error":"exists"}"#);
    assert!(
        matches!(w.outcome(), Outcome::Attached { .. }),
        "{:?}",
        w.files
    );
}

#[test]
fn a_conflict_on_the_first_try_is_a_failure() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.upload(409, br#"{"error":"exists"}"#);
    assert_eq!(failed(w.outcome()).code, "exists");
    assert!(w.temps().is_empty());
}

#[test]
fn a_source_that_cant_be_read_fails_and_leaves_no_temporary() {
    let mut w = World::with_task();
    // No `src` on the disk: the shell answers the read with a failure.
    w.attach_as(T1);
    let f = failed(w.outcome());
    assert_eq!(f.code, "file_io");
    assert!(w.temps().is_empty());
    assert!(w.open.is_empty());
}

#[test]
fn attaching_to_an_unknown_item_fails_before_reading() {
    let mut w = World::with_task();
    w.disk.insert(SRC.into(), vec![1]);
    w.files_event(FilesEvent::Attach {
        now: w.now,
        item: "nope".into(),
        transfer: T1.into(),
        source: FileSource(SRC.into()),
        size: 1,
        name: FileName("a".into()),
        kind: String::new(),
        added_at: None,
        once: false,
    });
    assert_eq!(failed(w.outcome()).code, "failed");
    assert!(!w.seen.iter().any(|s| matches!(s, Seen::Read(..))));
    assert!(w.temps().is_empty());
}

#[test]
fn a_transfer_name_in_use_is_refused() {
    let mut w = World::with_task();
    w.attach(b"x");
    // Waiting for the upload: `t1` runs still.
    w.attach_as(T1);
    assert_eq!(w.files.len(), 1, "{:?}", w.files);
    assert_eq!(failed(&w.files[0].1).code, "transfer_in_use");
    w.upload(200, b"");
    assert_eq!(w.files.len(), 2);
    // Done: the name is free again.
    w.files.clear();
    w.attach_as(T1);
    w.upload(200, b"");
    assert!(matches!(w.outcome(), Outcome::Attached { .. }));
}

#[test]
fn cancelling_mid_attach_ends_cancelled_with_nothing_uploaded() {
    let mut w = World::with_task();
    w.disk.insert(SRC.into(), bytes(3 * READ_MAX));
    w.auto_disk = false;
    w.attach_as(T1);
    // A stale sealed file is discarded, the header appended; the first read comes next.
    w.step();
    w.step();
    w.step();
    assert!(w.files.is_empty());
    w.cancel(T1);
    // The cancel itself ends at once.
    assert_eq!(
        w.files,
        [(
            Call::Cancel {
                transfer: T1.into()
            },
            Outcome::Cancelled
        )]
    );
    // The flow notices at its next step, discards its temporary and ends.
    w.auto_disk = true;
    w.settle();
    assert_eq!(w.files.len(), 2, "{:?}", w.files);
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    assert!(w.uploads.is_empty());
    assert!(!w.seen.iter().any(|s| matches!(s, Seen::Upload(_))));
    assert!(w.open.is_empty(), "{:?}", w.open);
    let attachments = &w.records[TASK].payload.as_ref().unwrap()["fields"]["attachments"];
    assert!(attachments.is_null());
}

#[test]
fn a_shell_failure_after_a_cancel_is_the_same_cancel() {
    let mut w = World::with_task();
    w.disk.insert(SRC.into(), bytes(2 * READ_MAX));
    w.auto_disk = false;
    w.attach_as(T1);
    w.step();
    w.step();
    w.cancel(T1);
    let at = w
        .open
        .iter()
        .position(|r| matches!(r.effect, Effect::Transfer(TransferOp::Read { .. })))
        .unwrap();
    let r = w.open.remove(at);
    w.feed(
        r.id.unwrap(),
        Answer::Failed {
            message: "aborted".into(),
        },
    );
    w.auto_disk = true;
    w.settle();
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert!(w.temps().is_empty());
}

#[test]
fn cancelling_between_upload_tries_stops_the_retries() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.upload(502, b"");
    // Waiting before the second try.
    w.cancel(T1);
    w.wait(1_000);
    // The first try went out, so the file may be on the server: a best-effort delete.
    w.expect_delete();
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert_eq!(w.uploads.len(), 1, "no second try");
    assert!(w.temps().is_empty());
    assert!(w.open.is_empty(), "{:?}", w.open);
}

#[test]
fn cancelling_after_the_upload_deletes_the_stored_file_and_records_nothing() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.auto_disk = false;
    w.upload(200, b"");
    // The core asks to keep the sealed copy; the cancel comes before the answer.
    w.cancel(T1);
    w.step();
    // The copy goes again, then the server's.
    w.step();
    w.expect_delete();
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    let attachments = &w.records[TASK].payload.as_ref().unwrap()["fields"]["attachments"];
    assert!(attachments.is_null());
    assert!(w.temps().is_empty());
    assert!(!w.disk.keys().any(|k| k.ends_with(".kept")));
}

#[test]
fn cancelling_an_unknown_transfer_is_fine_and_leaves_nothing_behind() {
    let mut w = World::with_task();
    w.cancel("never-ran");
    w.cancel("never-ran");
    assert_eq!(w.files.len(), 2);
    assert!(w.files.iter().all(|(_, o)| *o == Outcome::Cancelled));
    // A transfer by that name starts clean.
    w.files.clear();
    w.disk.insert(SRC.into(), vec![1, 2, 3]);
    w.attach_as("never-ran");
    w.upload(200, b"");
    assert!(matches!(w.outcome(), Outcome::Attached { .. }));
}

/// A file attached and on the "server": the entry's id.
fn stored(w: &mut World, data: &[u8]) -> String {
    w.attach(data);
    w.upload(200, b"");
    let id = attached(w);
    w.files.clear();
    w.seen.clear();
    id
}

fn opened(w: &World) -> (String, String, String, u64) {
    match w.flow_outcome() {
        Outcome::Opened {
            file,
            name,
            kind,
            size,
        } => (file.clone(), name.0.clone(), kind.clone(), *size),
        other => panic!("not opened: {other:?}"),
    }
}

#[test]
fn a_file_comes_down_streamed_and_opens_to_a_plain_temporary() {
    for size in [0, 1, 65_536, 3 * READ_MAX, 3 * READ_MAX + 7] {
        let mut w = World::with_task();
        let data = bytes(size);
        let id = stored(&mut w, &data);
        w.open_file(&id, "t2");
        w.download(200, b"", None);
        assert!(w.open.is_empty(), "{:?}", w.open);
        let (file, name, kind, got) = opened(&w);
        assert_eq!(
            (file.as_str(), name.as_str(), kind.as_str()),
            ("t2.plain", "gate.txt", "text/plain")
        );
        assert_eq!(got, size as u64);
        assert!(w.disk[&file] == data, "size {size}");
        // The sealed file is gone, the plain one is the shell's.
        assert_eq!(w.temps(), [&"t2.plain".to_owned()]);
        // The header first, then pieces of whole sealed chunks.
        let reads: Vec<_> = w
            .seen
            .iter()
            .filter_map(|s| match s {
                Seen::Read(f, o, l) if f == "t2.sealed" => Some((*o, *l)),
                _ => None,
            })
            .collect();
        assert_eq!(reads[0], (0, 24));
        assert!(
            reads[1..reads.len() - 1]
                .iter()
                .all(|(o, _)| (*o - 24) % (16 * (65_536 + 17)) == 0)
        );
        w.assert_bounded();
        assert!(w.progress.len() <= 11);
    }
}

#[test]
fn a_changed_file_is_corrupt_and_leaves_no_temporary() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(200_000));
    let path = w.server.keys().next().unwrap().clone();
    // A flipped byte in a middle chunk, in the last chunk, and a chunk too many.
    let mut middle = w.server[&path].clone();
    middle[100_000] ^= 1;
    let mut last = w.server[&path].clone();
    let end = last.len() - 5;
    last[end] ^= 1;
    let mut longer = w.server[&path].clone();
    longer.extend_from_slice(&[0; 40]);
    for (n, served) in [middle, last, longer].into_iter().enumerate() {
        w.files.clear();
        w.open_file(&id, &format!("c{n}"));
        w.download(200, b"", Some(served));
        assert_eq!(failed(w.flow_outcome()), &Failure::code("corrupt"), "{n}");
        assert!(w.temps().is_empty(), "{n}: {:?}", w.temps());
    }
}

#[test]
fn a_download_cut_short_is_incomplete_not_corrupt() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(200_000));
    let path = w.server.keys().next().unwrap().clone();
    let whole = w.server[&path].clone();
    // Mid-chunk (where a dropped connection lands), right after a whole chunk (no final tag),
    // inside the header, and nothing at all.
    let cuts = [70_000, 24 + 65_536 + 17, 3, 0];
    for (n, at) in cuts.into_iter().enumerate() {
        w.files.clear();
        w.open_file(&id, &format!("i{n}"));
        w.download(200, b"", Some(whole[..at].to_vec()));
        assert_eq!(
            failed(w.flow_outcome()),
            &Failure::code("incomplete"),
            "cut at {at}"
        );
        assert!(w.temps().is_empty(), "{n}: {:?}", w.temps());
    }
    // The whole file still opens.
    w.files.clear();
    w.open_file(&id, "whole");
    w.download(200, b"", Some(whole));
    assert!(matches!(w.flow_outcome(), Outcome::Opened { .. }));
}

#[test]
fn a_file_error_after_a_lost_answer_deletes_what_the_server_may_hold() {
    let mut w = World::with_task();
    w.attach(b"x");
    // The first try's answer is lost (the server may have stored the file), the second can't
    // read the sealed file.
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    w.wait(1_000);
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::FileFailed {
            message: "gone".into(),
        },
    );
    w.expect_delete();
    assert_eq!(failed(w.outcome()).code, "file_io");
    assert!(w.temps().is_empty());
    assert!(w.open.is_empty(), "{:?}", w.open);
}

#[test]
fn a_cancel_wins_over_a_file_error() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.cancel(T1);
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::FileFailed {
            message: "unreadable".into(),
        },
    );
    // That try never left, so there is nothing to delete.
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert!(w.temps().is_empty());
    assert!(w.open.is_empty(), "{:?}", w.open);
}

#[test]
fn only_transfers_take_a_file_failure() {
    let file_failed = Answer::FileFailed {
        message: "x".into(),
    };
    assert!(Expects::Transfer.fits(&file_failed));
    assert!(Expects::Transfer.fits(&Answer::Response {
        status: 200,
        body: Vec::new()
    }));
    // A fetch the shell answers so is its bug, refused rather than read as the network's.
    assert!(!Expects::Response.fits(&file_failed));
}

#[test]
fn a_cut_on_the_last_whole_chunk_of_an_exact_multiple_is_incomplete() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(2 * 65_536));
    let path = w.server.keys().next().unwrap().clone();
    let whole = w.server[&path].clone();
    assert_eq!(whole.len(), 24 + 2 * (65_536 + 17));
    w.open_file(&id, "m1");
    w.download(200, b"", Some(whole[..24 + 65_536 + 17].to_vec()));
    assert_eq!(failed(w.flow_outcome()), &Failure::code("incomplete"));
}

#[test]
fn without_a_size_only_a_missing_final_chunk_is_incomplete() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(200_000));
    let path = w.server.keys().next().unwrap().clone();
    let whole = w.server[&path].clone();
    let task = w.records.get_mut(TASK).unwrap();
    let entry = &mut task.payload.as_mut().unwrap()["fields"]["attachments"][&id]["fields"];
    entry.as_object_mut().unwrap().remove("size");
    // Mid-chunk can't be told from a change without the size; on a chunk boundary it can.
    for (n, (at, code)) in [(70_000, "corrupt"), (24 + 65_553, "incomplete")]
        .into_iter()
        .enumerate()
    {
        w.files.clear();
        w.open_file(&id, &format!("s{n}"));
        w.download(200, b"", Some(whole[..at].to_vec()));
        assert_eq!(
            failed(w.flow_outcome()),
            &Failure::code(code),
            "cut at {at}"
        );
    }
}

#[test]
fn a_sealed_file_the_shell_cannot_write_fails_file_io() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.open_file(&id, "t2");
    let r = w.next();
    assert!(matches!(
        r.effect,
        Effect::Transfer(TransferOp::Download { .. })
    ));
    w.answer(
        r.id.unwrap(),
        Answer::FileFailed {
            message: "disk full".into(),
        },
    );
    let failure = failed(w.flow_outcome());
    assert_eq!(failure.code, "file_io");
    assert_eq!(failure.message.as_deref(), Some("disk full"));
    assert!(w.temps().is_empty());
}

#[test]
fn an_upload_whose_file_cannot_be_read_is_not_tried_again() {
    let mut w = World::with_task();
    w.attach(b"x");
    let r = w.next();
    assert!(matches!(
        r.effect,
        Effect::Transfer(TransferOp::Upload { .. })
    ));
    w.answer(
        r.id.unwrap(),
        Answer::FileFailed {
            message: "unreadable".into(),
        },
    );
    // No `Wait`, no second try and no delete (nothing went out): it fails at once.
    assert!(w.open.is_empty(), "no retry: {:?}", w.open);
    let failure = failed(w.outcome());
    assert_eq!(failure.code, "file_io");
    assert_eq!(failure.message.as_deref(), Some("unreadable"));
    assert!(w.temps().is_empty());
    assert!(w.server.is_empty());
}

#[test]
fn a_download_that_fails_is_a_code_and_leaves_no_temporary() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.open_file(&id, "t2");
    w.download(404, br#"{"error":"not_found"}"#, None);
    assert_eq!(failed(w.flow_outcome()).code, "not_found");
    assert!(w.temps().is_empty());
    // No answer at all.
    w.files.clear();
    w.open_file(&id, "t3");
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    assert_eq!(failed(w.flow_outcome()), &Failure::code("unreachable"));
    assert!(w.temps().is_empty());
    // An attachment the task doesn't have.
    w.files.clear();
    w.open_file("nope", "t4");
    assert_eq!(failed(w.flow_outcome()), &Failure::code("not_found"));
}

#[test]
fn cancelling_an_open_discards_both_temporaries() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(3 * READ_MAX));
    w.open_file(&id, "t2");
    w.auto_disk = false;
    w.download(200, b"", None);
    // The header read is open: cancel, then let it go on.
    w.cancel("t2");
    w.auto_disk = true;
    w.settle();
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert!(w.temps().is_empty(), "{:?}", w.temps());
}

#[test]
fn failures_in_the_shells_words() {
    let http = |status, code: Option<&str>| {
        failure_of(&EngineError::Transport(TransportError::Http {
            status,
            code: code.map(str::to_owned),
        }))
        .code
    };
    assert_eq!(http(413, None), "http_413");
    assert_eq!(http(503, Some("busy")), "unreachable");
    assert_eq!(http(404, None), "http_404");
    assert_eq!(
        failure_of(&EngineError::Transport(TransportError::Network("x".into()))).code,
        "unreachable"
    );
    assert_eq!(failure_of(&EngineError::Locked).code, "locked");
}

#[test]
fn names_and_bytes_stay_out_of_debug() {
    let attach = FilesEvent::Attach {
        now: 1,
        item: "t".into(),
        transfer: "x".into(),
        source: FileSource("doc".into()),
        size: 6,
        name: FileName("secret-plan.txt".into()),
        kind: String::new(),
        added_at: None,
        once: false,
    };
    let opened = Outcome::Opened {
        file: "x.plain".into(),
        name: FileName("secret-plan.txt".into()),
        kind: "text/plain".into(),
        size: 6,
    };
    let shown = format!("{attach:?} {opened:?}");
    assert!(!shown.contains("secret"), "{shown}");
}

#[test]
fn short_reads_in_the_middle_of_a_file_are_not_its_end() {
    for cap in [1000, 70_000, 400_000] {
        for size in [0, 1, 65_536, 65_537, READ_MAX, 2 * READ_MAX + 5] {
            let mut w = World::with_task();
            w.short = Some(cap);
            let data = bytes(size);
            w.attach(&data);
            w.upload(200, b"");
            let id = attached(&w);
            let key = w.entry(&id)["key"].as_str().unwrap().to_owned();
            assert_eq!(w.entry(&id)["size"], size, "cap {cap} size {size}");
            assert!(
                decrypt_file(&w.uploads[0], &key).unwrap() == data,
                "attach cap {cap} size {size}"
            );
            w.assert_bounded();
            w.files.clear();
            w.open_file(&id, "t2");
            w.download(200, b"", None);
            let (file, _, _, got) = opened(&w);
            assert_eq!(got, size as u64);
            assert!(w.disk[&file] == data, "open cap {cap} size {size}");
            assert_eq!(w.temps(), [&"t2.plain".to_owned()]);
            w.assert_bounded();
        }
    }
}

#[test]
fn a_disk_that_returns_one_byte_per_read_still_works() {
    let mut w = World::with_task();
    w.short = Some(1);
    let data = bytes(300);
    w.attach(&data);
    w.upload(200, b"");
    let id = attached(&w);
    let key = w.entry(&id)["key"].as_str().unwrap().to_owned();
    assert!(decrypt_file(&w.uploads[0], &key).unwrap() == data);
    w.files.clear();
    w.open_file(&id, "t2");
    w.download(200, b"", None);
    let (file, _, _, size) = opened(&w);
    assert_eq!(size, 300);
    assert!(w.disk[&file] == data);
}

#[test]
fn cancelling_while_the_upload_is_out_deletes_what_the_server_stored() {
    let mut w = World::with_task();
    w.attach(b"x");
    // The cancel comes while the upload is on its way; the server stores the file anyway.
    w.cancel(T1);
    w.upload(200, b"");
    w.expect_delete();
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    let attachments = &w.records[TASK].payload.as_ref().unwrap()["fields"]["attachments"];
    assert!(attachments.is_null());
    assert!(w.temps().is_empty());
    assert!(w.open.is_empty(), "{:?}", w.open);
}

#[test]
fn a_stale_temporary_under_the_same_name_is_not_part_of_the_new_file() {
    let mut w = World::with_task();
    // Left behind by an earlier run that was killed mid-transfer.
    w.disk
        .insert(format!("{T1}.sealed"), b"stale bytes".to_vec());
    w.disk
        .insert(format!("{T1}.plain"), b"stale bytes".to_vec());
    let id = stored(&mut w, b"fresh");
    w.open_file(&id, T1);
    w.download(200, b"", None);
    let (file, ..) = opened(&w);
    assert_eq!(w.disk[&file], b"fresh");
}

#[test]
fn the_picked_file_s_handle_is_not_in_a_transfer_s_debug() {
    let op = TransferOp::Read {
        file: "content://secret/handle".into(),
        offset: 0,
        len: 1,
    };
    assert!(!format!("{op:?}").contains("secret"), "{op:?}");
}

fn restored(outcome: &Outcome) -> (u32, u32) {
    match outcome {
        Outcome::FilesRestored { uploaded, failed } => (*uploaded, *failed),
        other => panic!("not restored: {other:?}"),
    }
}

/// A stored file the server has lost since, with the engine's mark of a restart.
fn lost(w: &mut World, data: &[u8]) -> String {
    let id = stored(w, data);
    w.server.clear();
    w.uploads.clear();
    w.meta.insert("filesAfterRestart".into(), "1".into());
    id
}

#[test]
fn an_attached_file_and_an_opened_one_keep_their_sealed_copy() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    let path = w.server.keys().next().unwrap().clone();
    assert_eq!(w.disk[&format!("{id}.kept")], w.server[&path]);
    assert!(w.temps().is_empty());
    // Evicted, then opened: the download is kept again.
    w.disk.remove(&format!("{id}.kept"));
    w.open_file(&id, "t2");
    w.download(200, b"", None);
    let (file, ..) = opened(&w);
    assert_eq!(w.disk[&file], b"abc");
    assert_eq!(w.disk[&format!("{id}.kept")], w.server[&path]);
    assert!(!w.disk.contains_key("t2.sealed"));
}

#[test]
fn a_failed_open_keeps_nothing() {
    let mut w = World::with_task();
    let id = stored(&mut w, &bytes(200_000));
    w.disk.remove(&format!("{id}.kept"));
    let path = w.server.keys().next().unwrap().clone();
    let cut = w.server[&path][..70_000].to_vec();
    w.open_file(&id, "t2");
    w.download(200, b"", Some(cut));
    assert_eq!(failed(w.flow_outcome()).code, "incomplete");
    assert!(!w.disk.contains_key(&format!("{id}.kept")));
}

#[test]
fn restoring_files_with_nothing_to_do_asks_nothing() {
    let mut w = World::with_task();
    stored(&mut w, b"abc");
    w.restore_files();
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(restored(w.flow_outcome()), (0, 0));
}

#[test]
fn after_a_restart_the_lost_files_go_up_again_from_their_kept_copies() {
    let mut w = World::with_task();
    let id = lost(&mut w, &bytes(200_000));
    let kept = w.disk[&format!("{id}.kept")].clone();
    w.restore_files();
    w.expect_missing(&[&id]);
    w.upload(204, b"");
    assert_eq!(restored(w.flow_outcome()), (1, 0));
    assert_eq!(w.uploads, vec![kept.clone()]);
    assert_eq!(w.server.values().next(), Some(&kept));
    assert!(!w.after_restart(), "the mark is cleared");
    assert!(w.temps().is_empty());
    // And it opens again.
    w.files.clear();
    w.open_file(&id, "t2");
    w.download(200, b"", None);
    let (file, ..) = opened(&w);
    assert_eq!(w.disk[&file], bytes(200_000));
}

#[test]
fn a_file_the_server_has_or_the_shell_no_longer_keeps_is_skipped() {
    let mut w = World::with_task();
    let id = lost(&mut w, b"abc");
    w.disk.remove(&format!("{id}.kept"));
    w.restore_files();
    w.expect_missing(&[&id]);
    let r = w.next();
    let Effect::Transfer(TransferOp::Upload { file, .. }) = &r.effect else {
        panic!("not an upload: {:?}", r.effect)
    };
    assert_eq!(*file, format!("{id}.kept"));
    w.answer(
        r.id.unwrap(),
        Answer::FileFailed {
            message: "not kept".into(),
        },
    );
    // No tries: skipped, as `read` finding nothing is, and the mark goes.
    assert_eq!(restored(w.flow_outcome()), (0, 0));
    assert!(!w.after_restart());
    // The server has it: nothing goes up.
    w.files.clear();
    w.meta.insert("filesAfterRestart".into(), "1".into());
    w.restore_files();
    w.expect_missing(&[]);
    assert_eq!(restored(w.flow_outcome()), (0, 0));
    assert!(w.open.is_empty(), "{:?}", w.open);
}

#[test]
fn a_failure_that_may_pass_counts_as_failed_and_keeps_the_mark() {
    for status in [503, 429, 408] {
        let mut w = World::with_task();
        let id = lost(&mut w, b"abc");
        w.restore_files();
        w.expect_missing(&[&id]);
        // The upload's own tries, then it counts as failed and the mark stays.
        for ms in [1_000, 4_000, 15_000] {
            w.upload(status, b"");
            w.wait(ms);
        }
        w.upload(status, b"");
        assert_eq!(restored(w.flow_outcome()), (0, 1));
        assert!(w.after_restart(), "{status} was final");
    }
}

#[test]
fn a_402_stops_the_round_and_keeps_the_mark() {
    let mut w = World::with_task();
    let a = lost(&mut w, b"one");
    let b = stored(&mut w, b"two");
    w.server.clear();
    w.restore_files();
    w.expect_missing(&[&a, &b]);
    w.upload(402, br#"{"error":"sync_paused"}"#);
    // Nothing more goes up this round.
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(restored(w.flow_outcome()), (0, 0));
    assert!(w.after_restart());
}

#[test]
fn no_answer_ends_the_round_and_keeps_the_mark() {
    let mut w = World::with_task();
    let id = lost(&mut w, b"abc");
    w.restore_files();
    w.expect_missing(&[&id]);
    for ms in [1_000, 4_000, 15_000] {
        let r = w.next();
        w.answer(
            r.id.unwrap(),
            Answer::Failed {
                message: "offline".into(),
            },
        );
        w.wait(ms);
    }
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    assert_eq!(failed(w.flow_outcome()), &Failure::code("unreachable"));
    assert!(w.after_restart());
}

#[test]
fn a_restore_round_can_be_cancelled_and_keeps_the_mark() {
    let mut w = World::with_task();
    let a = lost(&mut w, b"one");
    let b = stored(&mut w, b"two");
    w.server.clear();
    w.restore_files();
    w.expect_missing(&[&a, &b]);
    w.cancel(T1);
    w.upload(204, b"");
    // The second file doesn't go up.
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(failed(w.flow_outcome()), &Failure::code("cancelled"));
    assert!(w.after_restart());
}

#[test]
fn a_copy_the_shell_cannot_keep_is_discarded() {
    let mut w = World::with_task();
    w.attach(b"x");
    w.auto_disk = false;
    w.upload(200, b"");
    let r = w.next();
    assert!(matches!(
        r.effect,
        Effect::Transfer(TransferOp::Keep { .. })
    ));
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "cross-device move".into(),
        },
    );
    w.step();
    w.auto_disk = true;
    w.settle();
    let id = attached(&w);
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    assert!(!w.disk.contains_key(&format!("{id}.kept")));
}

#[test]
fn a_409_counts_as_neither_and_clears_the_mark() {
    let mut w = World::with_task();
    let id = lost(&mut w, b"abc");
    w.restore_files();
    w.expect_missing(&[&id]);
    // Another device was first.
    w.upload(409, br#"{"error":"exists"}"#);
    assert_eq!(restored(w.flow_outcome()), (0, 0));
    assert!(!w.after_restart());
}

#[test]
fn the_files_of_records_that_waited_are_looked_for_and_taken_off_the_list() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.server.clear();
    w.uploads.clear();
    let queue = json!([{ "space": USER, "id": id, "item": TASK }]);
    w.meta.insert("filesToCheck".into(), queue.to_string());
    w.restore_files();
    w.expect_missing(&[&id]);
    w.upload(204, b"");
    assert_eq!(restored(w.flow_outcome()), (1, 0));
    assert_eq!(w.server.len(), 1);
    let left: Vec<Value> = serde_json::from_str(&w.meta["filesToCheck"]).unwrap();
    assert!(left.is_empty(), "{left:?}");
}

impl World {
    /// Records `text` as attachment `id`'s, with `textV` 1; the one `Done`.
    fn set_text(&mut self, id: &str, text: &str) -> (Call, Outcome) {
        self.set_text_on(TASK, id, text, 1, false)
    }

    /// Records `text` as attachment `id`'s of `item`; the one `Done`.
    fn set_text_on(
        &mut self,
        item: &str,
        id: &str,
        text: &str,
        text_v: u32,
        mark: bool,
    ) -> (Call, Outcome) {
        self.files.clear();
        self.files_event(FilesEvent::SetText {
            now: self.now,
            item: item.into(),
            id: id.into(),
            text: FileText(text.into()),
            text_v,
            mark,
        });
        assert_eq!(self.files.len(), 1, "one Done: {:?}", self.files);
        self.files.remove(0)
    }

    /// Sets an entry's field in the store, as a sync from another device would.
    fn put_entry(&mut self, id: &str, field: &str, value: Value) {
        let p = self
            .records
            .get_mut(TASK)
            .unwrap()
            .payload
            .as_mut()
            .unwrap();
        p["fields"]["attachments"][id]["fields"][field] = value;
    }
}

fn text_set(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::TextSet { text } => &text.0,
        other => panic!("no text set: {other:?}"),
    }
}

#[test]
fn set_text_json_shapes_and_debug() {
    let event: Event = serde_json::from_value(json!({
        "feature": "files", "event": "setText", "now": 5, "item": "t", "id": "a",
        "text": "Rechnung", "textV": 2
    }))
    .unwrap();
    assert_eq!(
        event,
        Event::Files(FilesEvent::SetText {
            now: 5,
            item: "t".into(),
            id: "a".into(),
            text: FileText("Rechnung".into()),
            text_v: 2,
            mark: false,
        })
    );
    assert!(!format!("{event:?}").contains("Rechnung"), "{event:?}");
    let done = FilesOp::Done {
        call: Call::SetText {
            item: "t".into(),
            id: "a".into(),
        },
        result: Outcome::TextSet {
            text: FileText("Rechnung".into()),
        },
    };
    let value = serde_json::to_value(&done).unwrap();
    assert_eq!(
        value,
        json!({"op":"done","call":{"call":"setText","item":"t","id":"a"},
               "result":{"outcome":"textSet","text":"Rechnung"}})
    );
    assert_eq!(serde_json::from_value::<FilesOp>(value).unwrap(), done);
    assert!(!format!("{done:?}").contains("Rechnung"), "{done:?}");
    assert_eq!(
        serde_json::to_value(Outcome::TextUnchanged).unwrap(),
        json!({"outcome":"textUnchanged"})
    );
    let mark: Event = serde_json::from_value(json!({"feature":"files","event":"setText","now":1,
        "item":"t","id":"a","text":"","textV":2,"mark":true}))
    .unwrap();
    assert!(matches!(
        mark,
        Event::Files(FilesEvent::SetText { mark: true, .. })
    ));
}

#[test]
fn set_text_stores_the_text_tidied_and_waiting_to_sync() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    let raw = "  Größe\r\n\r\n\r\n\r\nder   Rechnung\t \n 😀 Ende  \n\n";
    let (call, outcome) = w.set_text(&id, raw);
    assert_eq!(
        call,
        Call::SetText {
            item: TASK.into(),
            id: id.clone()
        }
    );
    // `tidyText`: CRLF to LF, runs of blanks to one space, at most one empty line, trimmed.
    let kept = "Größe\n\nder Rechnung\n😀 Ende";
    assert_eq!(text_set(&outcome), kept);
    assert_eq!(w.entry(&id)["text"], kept);
    assert_eq!(w.entry(&id)["textV"].as_f64(), Some(1.0));
    // Written as any edit is: waiting for the next push.
    assert!(w.records[TASK].dirty);

    // OCR (2) found nothing: `''`, recorded as tried.
    let (_, outcome) = w.set_text_on(TASK, &id, " \n ", 2, false);
    assert_eq!(text_set(&outcome), "");
    assert_eq!(w.entry(&id)["text"], "");
    assert_eq!(w.entry(&id)["textV"].as_f64(), Some(2.0));
}

#[test]
fn set_text_leaves_a_removed_attachment_as_it_is() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.put_entry(&id, "deletedAt", json!("2026-12-01T10:00:00.000Z"));
    let before = w.records[TASK].clone();
    for mark in [false, true] {
        let (_, outcome) = w.set_text_on(TASK, &id, "Quittung", 1, mark);
        assert_eq!(outcome, Outcome::TextUnchanged);
        assert_eq!(w.records[TASK], before);
    }
}

#[test]
fn ocr_text_from_another_device_is_not_overwritten_by_own_text() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.put_entry(&id, "text", json!("read by OCR"));
    w.put_entry(&id, "textV", json!(2));
    let before = w.records[TASK].clone();
    for (text, mark) in [("own", false), ("own", true), ("", false)] {
        let (_, outcome) = w.set_text_on(TASK, &id, text, 1, mark);
        assert_eq!(outcome, Outcome::TextUnchanged, "{text:?} {mark}");
        assert_eq!(w.records[TASK], before);
    }
}

#[test]
fn a_mark_is_skipped_when_the_same_textv_is_there_already() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    let (_, outcome) = w.set_text_on(TASK, &id, "layer", 2, true);
    assert_eq!(text_set(&outcome), "layer");
    // Another mark at 2 (a second device, a repeat): `>=` leaves it.
    let before = w.records[TASK].clone();
    let (_, outcome) = w.set_text_on(TASK, &id, "other", 2, true);
    assert_eq!(outcome, Outcome::TextUnchanged);
    assert_eq!(w.records[TASK], before);
    // The text after OCR at the same textV goes in on top of the mark.
    let (_, outcome) = w.set_text_on(TASK, &id, "layer and OCR", 2, false);
    assert_eq!(text_set(&outcome), "layer and OCR");
}

#[test]
fn ocr_that_read_nothing_keeps_the_text_the_mark_kept() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    w.set_text_on(TASK, &id, "text layer", 2, true);
    let before = w.records[TASK].clone();
    let (_, outcome) = w.set_text_on(TASK, &id, "", 2, false);
    assert_eq!(outcome, Outcome::TextUnchanged);
    assert_eq!(w.records[TASK], before);
    assert_eq!(w.entry(&id)["text"], "text layer");
}

#[test]
fn a_mark_without_text_keeps_the_stored_text() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    // Own text (1) read before; now OCR (2) starts, its mark has found nothing yet.
    w.set_text(&id, "own text");
    let (_, outcome) = w.set_text_on(TASK, &id, "", 2, true);
    assert_eq!(text_set(&outcome), "own text");
    assert_eq!(w.entry(&id)["text"], "own text");
    assert_eq!(w.entry(&id)["textV"].as_f64(), Some(2.0));
}

#[test]
fn set_text_works_on_a_comments_attachment() {
    const COMMENT: &str = "00000000-0000-4000-8000-0000000000c1";
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    // The attachment as it is on a comment (`Attach` takes a comment's id as a task's).
    let mut comment = w.records[TASK].clone();
    comment.id = COMMENT.into();
    let p = comment.payload.as_mut().unwrap();
    p["type"] = json!("comment");
    p["fields"]["item"] = json!(TASK);
    p["fields"]["body"] = json!("see the file");
    w.records.insert(COMMENT.into(), comment);
    let (call, outcome) = w.set_text_on(COMMENT, &id, "Quittung", 1, false);
    assert_eq!(
        call,
        Call::SetText {
            item: COMMENT.into(),
            id: id.clone()
        }
    );
    assert_eq!(text_set(&outcome), "Quittung");
    let p = w.records[COMMENT].payload.as_ref().unwrap();
    assert_eq!(
        p["fields"]["attachments"][&id]["fields"]["text"],
        "Quittung"
    );
    assert!(w.records[COMMENT].dirty);
}

#[test]
fn a_records_files_share_128_kib_of_text() {
    let mut w = World::with_task();
    let ids: Vec<String> = (0..6).map(|_| stored(&mut w, b"abc")).collect();
    let long = "a".repeat(30 * 1024);
    let kept: Vec<usize> = ids
        .iter()
        .map(|id| text_set(&w.set_text(id, &long).1).len())
        .collect();
    // Five files of 24 KiB, the sixth what's left of 128 KiB.
    assert_eq!(kept, [24_576, 24_576, 24_576, 24_576, 24_576, 8_192]);
    // A removed file's text doesn't count: the sixth gets its full 24 KiB once one goes.
    w.put_entry(&ids[0], "deletedAt", json!("2026-12-01T10:00:00.000Z"));
    w.put_entry(&ids[5], "textV", json!(0));
    assert_eq!(text_set(&w.set_text(&ids[5], &long).1).len(), 24_576);
}

#[test]
fn set_text_caps_a_file_at_24_kib_between_characters() {
    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    // 3-byte characters with one ASCII byte first: 24 KiB falls inside one.
    let long = format!("a{}", "€".repeat(10_000));
    let (_, outcome) = w.set_text(&id, &long);
    let kept = text_set(&outcome).to_owned();
    assert_eq!(kept.len(), 1 + 3 * ((24 * 1024 - 1) / 3));
    assert!(long.starts_with(&kept));
    assert_eq!(w.entry(&id)["text"], kept.as_str());
}

#[test]
fn set_text_on_a_missing_attachment_or_item_fails_writing_nothing() {
    let mut w = World::with_task();
    stored(&mut w, b"abc");
    let before = w.records[TASK].clone();
    let (_, outcome) = w.set_text("no-such-file", "x");
    assert_eq!(failed(&outcome).code, "not_found");
    assert_eq!(w.records[TASK], before);
    w.files.clear();
    w.files_event(FilesEvent::SetText {
        now: w.now,
        item: "no-such-task".into(),
        id: "a".into(),
        text: FileText("x".into()),
        text_v: 1,
        mark: false,
    });
    assert_eq!(failed(&w.files[0].1).code, "not_found");
}

#[cfg(feature = "screens")]
#[test]
fn search_finds_a_word_of_the_text_afterwards() {
    use ensydo_core::screens::Cx;
    use ensydo_core::screens::search::{HitSource, build};
    use ensydo_core::screens::zone::Tz;
    use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};

    let mut w = World::with_task();
    let id = stored(&mut w, b"abc");
    let search = |w: &World| {
        let list = Record {
            id: USER.into(),
            space_id: USER.into(),
            payload: Some(obj(json!({
                "type": "list", "schema": 4, "t": "00000000100aa",
                "fields": { "name": "Inbox", "inbox": true, "order": "a0", "deletedAt": null },
            }))),
        };
        let records: Vec<_> = std::iter::once(list)
            .chain(w.records.values().map(|r| Record {
                id: r.id.clone(),
                space_id: r.space_id.clone(),
                payload: r.payload.clone(),
            }))
            .collect();
        let watched = indexmap::IndexMap::new();
        let view = project(
            records,
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some(USER),
                watched: &watched,
                owners: &ListOwners::default(),
            },
        );
        let cx = Cx {
            now: 1_765_796_400_000.0,
            today: "2026-12-15".into(),
            tz: Tz::named("Europe/Berlin"),
            me: Some(USER.into()),
            inbox_name: "Inbox".into(),
            language: ensydo_core::screens::Language::default(),
            week_start: 1,
            email: None,
            people: std::sync::Arc::default(),
            emails: std::sync::Arc::default(),
        };
        build(&view, &cx, "quittung", &[])
    };
    assert!(search(&w).tasks.is_empty());
    w.set_text(&id, "Die Quittung vom Mai");
    let found = search(&w);
    assert_eq!(found.tasks.len(), 1, "{found:?}");
    let context = found.tasks[0].context.as_ref().unwrap();
    assert!(
        matches!(context.source, HitSource::File { .. }),
        "{context:?}"
    );
    assert!(context.text.contains("Quittung"), "{context:?}");
}

#[cfg(feature = "screens")]
mod comment_files {
    use super::*;
    use ensydo_core::features::files::Picked;

    use ensydo_kernel::encoding::to_base64;
    use ensydo_kernel::keys::{derive_id_key, record_ids};

    const A: &str = "src-a";

    /// [`World::with_task`] with the space's key, as a list has (a comment is written with it).
    fn world() -> World {
        let mut w = World::with_task();
        give_key(&mut w, USER);
        w
    }

    /// The key of list `space`, on this device.
    fn give_key(w: &mut World, space: &str) {
        let id_key = derive_id_key(&[0x5c; 32]).unwrap();
        let id = record_ids::key(id_key.as_slice(), space, 1).unwrap();
        let key = json!({
            "type": "key", "schema": 4, "spaceId": space, "version": 1,
            "key": to_base64(&[7; 32]), "t": "00000000100aadev1",
        });
        w.records.insert(
            id.clone(),
            LocalRecord {
                id,
                space_id: USER.into(),
                key_id: "master".into(),
                payload: key.as_object().cloned(),
                seq: 1,
                dirty: false,
                rev: 1,
                synced: None,
                pending: None,
                sent: Vec::new(),
            },
        );
    }
    const B: &str = "src-b";
    const OTHER: &str = "listOther111";
    const MOVED: &str = "taskMoved111";

    /// The task goes to the list [`OTHER`], as [`MOVED`].
    fn move_task(w: &mut World) {
        move_on(w, TASK, OTHER, MOVED);
    }

    /// Task `from` goes to the list `space`, as `to`.
    fn move_on(w: &mut World, from: &str, space: &str, to: &str) {
        give_key(w, space);
        let mut task = w.records.remove(from).unwrap();
        task.id = to.into();
        task.space_id = space.into();
        let former = &mut task.payload.as_mut().unwrap()["fields"]["formerIds"];
        let mut ids = former.as_array().cloned().unwrap_or_default();
        ids.push(json!(from));
        *former = json!(ids);
        w.records.insert(to.into(), task);
    }

    /// The one open request, a file's copy to another list: its path and what it says, answered
    /// with `status`.
    fn copied(w: &mut World, status: u16) -> (String, Value) {
        let r = w.next();
        let Effect::Server(ServerOp::Fetch {
            method, path, body, ..
        }) = &r.effect
        else {
            panic!("not a copy: {:?}", r.effect)
        };
        assert_eq!(*method, Method::Post);
        let said = (path.clone(), serde_json::from_slice(body).unwrap());
        let answer = Answer::Response {
            status,
            body: vec![],
        };
        w.answer(r.id.unwrap(), answer);
        said
    }

    fn picked(source: &str, name: &str, kind: &str, w: &World) -> Picked {
        Picked {
            source: FileSource(source.into()),
            size: w.disk[source].len() as u64,
            name: FileName(name.into()),
            kind: kind.into(),
        }
    }

    /// Sends " Look " with `a.txt` and `b.png` on the task, as transfer `t1`.
    fn send(w: &mut World) {
        w.disk.insert(A.into(), bytes(70_000));
        w.disk.insert(B.into(), b"pixels".to_vec());
        let files = vec![
            picked(A, "a.txt", "", w),
            picked(B, "b.png", "image/png", w),
        ];
        w.files_event(FilesEvent::Comment {
            now: T0,
            task_id: TASK.into(),
            transfer: T1.into(),
            body: " Look ".into(),
            files,
        });
    }

    // @feature:attachments.add
    #[test]
    fn a_local_profile_stores_a_comments_files_on_the_device() {
        let mut w = world();
        w.files_event(FilesEvent::Local { now: T0 });
        w.files.clear();
        send(&mut w);
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert!(
            matches!(w.flow_outcome(), Outcome::Commented { .. }),
            "{:?}",
            w.files
        );
        assert!(w.uploads.is_empty());
        let stored = w.disk.keys().filter(|k| k.ends_with(".local")).count();
        assert_eq!(stored, 2, "{:?}", w.disk.keys());
        assert!(w.temps().is_empty(), "{:?}", w.temps());
    }

    /// The open upload's path.
    fn upload_path(w: &World) -> String {
        match &w.open[..] {
            [r] => match &r.effect {
                Effect::Transfer(TransferOp::Upload { path, .. }) => path.clone(),
                other => panic!("not an upload: {other:?}"),
            },
            other => panic!("one open request: {other:?}"),
        }
    }

    fn comments(w: &World) -> Vec<&LocalRecord> {
        w.records
            .values()
            .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "comment"))
            .collect()
    }

    #[test]
    fn the_event_reads_from_json_and_hides_its_files() {
        let event: Event = serde_json::from_value(json!({
            "feature": "files", "event": "comment", "now": 5, "taskId": "t", "transfer": "x",
            "body": "hi", "files": [{ "source": "doc-1", "size": 3, "name": "a.txt" }]
        }))
        .unwrap();
        assert_eq!(
            event,
            Event::Files(FilesEvent::Comment {
                now: 5,
                task_id: "t".into(),
                transfer: "x".into(),
                body: "hi".into(),
                files: vec![Picked {
                    source: FileSource("doc-1".into()),
                    size: 3,
                    name: FileName("a.txt".into()),
                    kind: String::new(),
                }],
            })
        );
        let shown = format!("{event:?}");
        assert!(
            !shown.contains("a.txt") && !shown.contains("doc-1"),
            "{shown}"
        );
        let done = serde_json::to_value(FilesOp::Done {
            call: Call::Comment {
                task_id: "t".into(),
                transfer: "x".into(),
            },
            result: Outcome::Commented { id: "c".into() },
        })
        .unwrap();
        assert_eq!(
            done,
            json!({ "op": "done", "call": { "call": "comment", "taskId": "t", "transfer": "x" },
                "result": { "outcome": "commented", "id": "c" } })
        );
    }

    #[test]
    fn the_files_go_up_under_the_comment_then_it_is_written_with_them() {
        let mut w = world();
        let before = w.pushes;
        send(&mut w);
        // Nothing written until the files are up.
        assert!(comments(&w).is_empty());
        let first = upload_path(&w);
        w.upload(200, b"");
        let second = upload_path(&w);
        w.upload(200, b"");
        assert!(w.open.is_empty(), "{:?}", w.open);
        let id = match w.flow_outcome() {
            Outcome::Commented { id } => id.clone(),
            other => panic!("not commented: {other:?}"),
        };
        // Each file under the comment, in the task's space.
        for path in [&first, &second] {
            assert!(path.ends_with(&format!("?item={id}")), "{path}");
        }
        let record = &w.records[&id];
        assert_eq!(record.space_id, USER);
        let fields = &record.payload.as_ref().unwrap()["fields"];
        assert_eq!(fields["item"], TASK);
        assert_eq!(fields["body"], "Look");
        assert_eq!(fields["author"], USER);
        let created = fields["createdAt"].as_str().unwrap();
        assert_eq!(created, "2025-12-06T05:46:40.000Z");
        let files = fields["attachments"].as_object().unwrap();
        assert_eq!(files.len(), 2);
        let entry = |path: &str| {
            let file_id = path.split('?').next().unwrap().rsplit('/').next().unwrap();
            &files[file_id]["fields"]
        };
        let (a, b) = (entry(&first), entry(&second));
        assert_eq!(
            (&a["name"], &a["type"], &a["size"]),
            (&json!("a.txt"), &json!("text/plain"), &json!(70_000))
        );
        assert_eq!(
            (&b["name"], &b["type"], &b["size"]),
            (&json!("b.png"), &json!("image/png"), &json!(6))
        );
        // The web's `createComment`: the first at `createdAt`, the next a ms later.
        assert_eq!(a["addedAt"], created);
        assert_eq!(b["addedAt"], "2025-12-06T05:46:40.001Z");
        assert!(a["deletedAt"].is_null());
        // Sealed as the web opens them.
        assert_eq!(
            decrypt_file(&w.uploads[0], a["key"].as_str().unwrap()).unwrap(),
            bytes(70_000)
        );
        assert_eq!(
            decrypt_file(&w.uploads[1], b["key"].as_str().unwrap()).unwrap(),
            b"pixels"
        );
        // No temporary left; this device keeps the sealed copies, as for an attachment.
        assert!(w.temps().is_empty(), "{:?}", w.temps());
        assert_eq!(w.disk.keys().filter(|k| k.ends_with(".kept")).count(), 2);
        // Progress over both files together, ending at the whole.
        assert_eq!(w.progress.last(), Some(&(T1.to_owned(), 70_006, 70_006)));
        assert!(
            w.progress
                .iter()
                .all(|(_, done, total)| done <= total && *total == 70_006)
        );
        assert_eq!(w.pushes, before + 1);
    }

    // @feature:comments.add
    // @feature:tasks.move
    #[test]
    fn a_task_moved_while_its_comments_files_go_up_has_them_in_its_new_list() {
        let mut w = world();
        send(&mut w);
        let first = upload_path(&w);
        w.upload(200, b"");
        let second = upload_path(&w);
        move_task(&mut w);
        w.upload(200, b"");
        // They went up to the list it was in: the server copies each over before it's written.
        let mut copies = Vec::new();
        for path in [&first, &second] {
            assert!(comments(&w).is_empty());
            let file = path.split('?').next().unwrap().rsplit('/').next().unwrap();
            let (to, body) = copied(&mut w, 200);
            assert_eq!(to, format!("/spaces/{OTHER}/files/{file}/copy"));
            assert_eq!(body["from"], USER);
            copies.push(body["item"].clone());
        }
        assert!(w.open.is_empty(), "{:?}", w.open);
        let id = match w.flow_outcome() {
            Outcome::Commented { id } => id.clone(),
            other => panic!("not commented: {other:?}"),
        };
        assert_eq!(copies, [id.as_str(), id.as_str()]);
        let record = &w.records[&id];
        assert_eq!(record.space_id, OTHER);
        let fields = &record.payload.as_ref().unwrap()["fields"];
        assert_eq!(fields["item"], MOVED);
        assert_eq!(fields["attachments"].as_object().unwrap().len(), 2);
    }

    // @feature:comments.add
    // @feature:tasks.move
    #[test]
    fn a_task_moved_again_while_its_comments_files_are_copied_has_the_comment() {
        // On to a third list, or back to the one the files are in.
        for (space, copies) in [("listThird111", 2), (USER, 0)] {
            let mut w = world();
            send(&mut w);
            w.upload(200, b"");
            move_task(&mut w);
            w.upload(200, b"");
            copied(&mut w, 200);
            move_on(&mut w, MOVED, space, "taskAgain111");
            copied(&mut w, 200);
            for _ in 0..copies {
                assert!(comments(&w).is_empty());
                let (to, body) = copied(&mut w, 200);
                assert!(to.starts_with(&format!("/spaces/{space}/files/")), "{to}");
                assert_eq!(body["from"], USER);
            }
            assert!(w.open.is_empty(), "{:?}", w.open);
            let id = match w.flow_outcome() {
                Outcome::Commented { id } => id.clone(),
                other => panic!("not commented: {other:?}"),
            };
            let record = &w.records[&id];
            assert_eq!(record.space_id, space);
            let fields = &record.payload.as_ref().unwrap()["fields"];
            assert_eq!(fields["item"], "taskAgain111");
        }
    }

    // @feature:comments.add
    // @feature:tasks.move
    #[test]
    fn a_comment_with_files_for_a_task_that_has_moved_goes_to_its_new_list() {
        let mut w = world();
        move_task(&mut w);
        send(&mut w);
        for _ in 0..2 {
            w.upload_to(OTHER, 200, b"");
        }
        let id = match w.flow_outcome() {
            Outcome::Commented { id } => id.clone(),
            other => panic!("not commented: {other:?}"),
        };
        assert_eq!(w.records[&id].space_id, OTHER);
    }

    // @feature:comments.add
    // @feature:tasks.move
    #[test]
    fn a_comments_file_that_cant_follow_its_task_writes_nothing() {
        let mut w = world();
        send(&mut w);
        w.upload(200, b"");
        move_task(&mut w);
        w.upload(200, b"");
        copied(&mut w, 403);
        // Those up come back off, and the app keeps the text and the files.
        w.expect_delete();
        w.expect_delete();
        assert!(w.open.is_empty(), "{:?}", w.open);
        failed(w.flow_outcome());
        assert!(comments(&w).is_empty());
    }

    #[test]
    fn a_refused_file_takes_back_those_up_and_writes_nothing() {
        let mut w = world();
        send(&mut w);
        w.upload(200, b"");
        w.upload(413, br#"{"error":"quota"}"#);
        // The first file comes back off the server.
        w.expect_delete();
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert_eq!(failed(w.flow_outcome()).code, "quota");
        assert!(comments(&w).is_empty());
        assert!(w.temps().is_empty(), "{:?}", w.temps());
        assert_eq!(w.disk.keys().filter(|k| k.ends_with(".kept")).count(), 0);
    }

    #[test]
    fn a_write_that_fails_after_the_comment_is_stored_keeps_its_files() {
        let mut w = world();
        send(&mut w);
        w.upload(200, b"");
        // The comment is stored, then saving the clock fails: the write errs, the comment is there.
        w.failing_meta = Some("clock");
        w.upload(200, b"");
        assert!(w.open.is_empty(), "{:?}", w.open);
        let id = match w.flow_outcome() {
            Outcome::Commented { id } => id.clone(),
            other => panic!("not commented: {other:?}"),
        };
        assert_eq!(comments(&w).len(), 1);
        assert_eq!(comments(&w)[0].id, id);
        assert_eq!(w.disk.keys().filter(|k| k.ends_with(".kept")).count(), 2);
    }

    #[test]
    fn a_time_with_no_date_for_a_later_file_sends_nothing() {
        let mut w = world();
        w.disk.insert(A.into(), b"one".to_vec());
        w.disk.insert(B.into(), b"two".to_vec());
        let files = vec![picked(A, "a.txt", "", &w), picked(B, "b.txt", "", &w)];
        // The last time a date has: the first file's is fine, the second's (a ms later) isn't.
        w.files_event(FilesEvent::Comment {
            now: 8_640_000_000_000_000,
            task_id: TASK.into(),
            transfer: T1.into(),
            body: String::new(),
            files,
        });
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert!(w.uploads.is_empty());
        failed(w.flow_outcome());
        assert!(comments(&w).is_empty());
        assert_eq!(w.disk.keys().filter(|k| k.ends_with(".kept")).count(), 0);
    }

    #[test]
    fn a_cancel_between_files_takes_back_those_up() {
        let mut w = world();
        send(&mut w);
        w.upload(200, b"");
        w.cancel(T1);
        // The second file's answer comes after the cancel: it comes back off, then the first.
        w.upload(200, b"");
        w.expect_delete();
        w.expect_delete();
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert_eq!(failed(w.flow_outcome()).code, "cancelled");
        assert!(comments(&w).is_empty());
        assert!(w.temps().is_empty(), "{:?}", w.temps());
    }

    #[test]
    fn no_files_or_no_task_writes_nothing() {
        let mut w = world();
        w.files_event(FilesEvent::Comment {
            now: T0,
            task_id: TASK.into(),
            transfer: T1.into(),
            body: "hi".into(),
            files: Vec::new(),
        });
        assert_eq!(failed(w.flow_outcome()).code, "no_files");
        let mut w = world();
        w.disk.insert(A.into(), b"x".to_vec());
        let files = vec![picked(A, "a.txt", "", &w)];
        w.files_event(FilesEvent::Comment {
            now: T0,
            task_id: "nope".into(),
            transfer: T1.into(),
            body: String::new(),
            files,
        });
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert_eq!(failed(w.flow_outcome()).code, "not_found");
        assert!(w.seen.iter().all(|s| !matches!(s, Seen::Read(..))));
    }

    #[test]
    fn the_card_shows_a_comments_files() {
        use ensydo_core::screens::attachment::Kind;
        use ensydo_core::screens::{self, Language, Screen, ScreenKey};
        let mut w = world();
        let key = ScreenKey::Task { id: TASK.into() };
        for e in [
            screens::Event::Start {
                now: T0,
                zone: "Europe/Berlin".into(),
                me: Some(USER.into()),
                inbox_name: "Inbox".into(),
                language: Language::default(),
                week_starts_on: None,
                server: None,
                email: None,
            },
            screens::Event::Show { key: key.clone() },
        ] {
            let requests = w.core.update(Event::Screens(e));
            w.take(requests);
            w.settle();
        }
        send(&mut w);
        w.upload(200, b"");
        w.upload(200, b"");
        let Some(Screen::Task(card)) = w.core.screen(&key) else {
            panic!("no card")
        };
        let [comment] = &card.comments[..] else {
            panic!("{:?}", card.comments)
        };
        assert_eq!(comment.attachments, 2);
        let names: Vec<_> = comment
            .files
            .iter()
            .map(|f| (f.name.as_str(), f.kind))
            .collect();
        assert_eq!(names, [("a.txt", Kind::Text), ("b.png", Kind::Image)]);
        // The task's own files stay its own.
        assert!(card.attachments.is_empty());
    }
}

/// The edited `data` in the place of attachment `id`, as transfer `t2`.
#[cfg(feature = "screens")]
fn replace(w: &mut World, id: &str, data: &[u8]) {
    w.disk.insert(SRC.into(), data.to_vec());
    w.files.clear();
    w.files_event(FilesEvent::Replace {
        now: w.now + 60_000,
        item: TASK.into(),
        id: id.into(),
        transfer: "t2".into(),
        source: FileSource(SRC.into()),
        size: data.len() as u64,
        name: FileName("edited.png".into()),
        kind: "image/png".into(),
    });
}

/// A local profile's engine ([`FilesEvent::Local`]) with a task stored.
#[cfg(feature = "screens")]
fn local_with_task() -> World {
    let mut w = World::with_task();
    w.files_event(FilesEvent::Local { now: T0 });
    assert_eq!(w.files, [(Call::Local, Outcome::Local)]);
    w.files.clear();
    w
}

/// An account event's end, the store answered.
#[cfg(feature = "screens")]
fn account(
    w: &mut World,
    event: ensydo_core::features::account::Event,
) -> ensydo_core::features::account::Outcome {
    use ensydo_core::features::account::AccountOp;
    let mut ended = None;
    let mut requests = w.core.update(Event::Account(event));
    loop {
        for r in &requests {
            if let Effect::Account(AccountOp::Done { result, .. }) = &r.effect {
                ended = Some(result.clone());
            }
        }
        w.take(requests);
        let stored = |r: &Request| matches!(r.effect, Effect::Storage(_));
        let Some(at) = w.open.iter().position(stored) else {
            return ended.unwrap();
        };
        let r = w.open.remove(at);
        let answer = w.answer_of(&r.effect);
        requests = w.core.resolve_at(r.id.unwrap(), w.now, answer).unwrap();
    }
}

/// A profile back from its bundle (Keep using this device only, or a Start syncing given up)
/// keeps what's attached on this device again, in a core that never started it locally: there's
/// no server to send it to (a1jkqT0O).
// @feature:sync.start
// @feature:sync.local-tasks-choice
#[cfg(feature = "screens")]
#[test]
fn a_profile_back_from_its_bundle_keeps_its_files_on_the_device() {
    use ensydo_core::features::account::{Event as AccountEvent, Outcome as Ended};
    let mut w = World::closed();
    let start = AccountEvent::StartLocal {
        now: T0,
        user_id: USER.into(),
        kept: false,
    };
    assert_eq!(account(&mut w, start), Ended::Unlocked { unlocked: true });
    let open = || SyncEvent::Open {
        now: T0,
        user_id: USER.into(),
        before_merge: false,
    };
    w.sync_event(open());
    let Ended::LocalPacked { bundle, .. } = account(
        &mut w,
        AccountEvent::PackLocal {
            now: T0,
            files: false,
        },
    ) else {
        panic!("not packed")
    };

    let mut back = World::closed();
    let restore = AccountEvent::RestoreLocal {
        now: T0,
        bundle,
        moved: None,
    };
    assert!(matches!(
        account(&mut back, restore),
        Ended::LocalRestored { .. }
    ));
    back.sync_event(open());
    back.sync_event(SyncEvent::Write {
        now: T0,
        record: RecordRef {
            space_id: USER.into(),
            id: TASK.into(),
            key_id: "master".into(),
        },
        fields: obj(json!({ "title": "x", "order": "a0" })),
    });
    back.files.clear();
    back.attach(b"the code for the gate is 4711");
    assert!(back.open.is_empty(), "{:?}", back.open);
    let id = attached(&back);
    assert!(back.disk.contains_key(&format!("{id}.local")));
}

// @feature:attachments.add
#[cfg(feature = "screens")]
#[test]
fn a_local_profile_keeps_its_files_sealed_on_the_device_and_opens_them_there() {
    let mut w = local_with_task();
    let data = bytes(3 * READ_MAX + 7);
    w.attach(&data);
    // No server is asked: the sealed file is stored as the only copy, `<id>.local`.
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert!(w.uploads.is_empty());
    let id = attached(&w);
    let stored = format!("{id}.local");
    let key = w.entry(&id)["key"].as_str().unwrap().to_owned();
    assert_eq!(decrypt_file(&w.disk[&stored], &key).unwrap(), data);
    assert!(!w.disk.contains_key(&format!("{id}.kept")));
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    assert_eq!(w.entry(&id)["size"], data.len());
    // It opens from there, without a download, and stays.
    w.files.clear();
    w.seen.clear();
    w.open_file(&id, "t2");
    assert!(w.open.is_empty(), "{:?}", w.open);
    let (file, name, ..) = opened(&w);
    assert_eq!((file.as_str(), name.as_str()), ("t2.plain", "gate.txt"));
    assert!(w.disk[&file] == data);
    assert!(w.disk.contains_key(&stored));
    assert!(!w.seen.contains(&Seen::Download("t2.sealed".into())));
    w.assert_bounded();
    // No server to lose it: nothing to restore, nothing asked.
    w.files.clear();
    w.files_event(FilesEvent::RestoreFiles {
        now: T0,
        transfer: "r".into(),
    });
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(restored(w.flow_outcome()), (0, 0));
}

// @feature:attachments.add
#[cfg(feature = "screens")]
#[test]
fn a_profile_started_locally_or_from_a_backup_keeps_its_files_without_being_told() {
    use ensydo_core::features::account::{Event as AccountEvent, Password};
    let started = |event: AccountEvent| {
        let mut w = World::with_task();
        let requests = w.core.update(Event::Account(event));
        w.take(requests);
        w.settle();
        w.files.clear();
        w.attach(b"the code for the gate is 4711");
        assert!(w.uploads.is_empty());
        let id = attached(&w);
        assert!(
            w.disk.contains_key(&format!("{id}.local")),
            "{:?}",
            w.disk.keys()
        );
    };
    started(AccountEvent::StartLocal {
        now: T0,
        user_id: USER.into(),
        kept: false,
    });
    started(AccountEvent::OpenBackup {
        now: T0,
        user_id: USER.into(),
        manifest: "m".into(),
        records: "r".into(),
        recovery_key: Password(Zeroizing::new("k".into())),
    });
}

#[cfg(feature = "screens")]
#[test]
fn an_edited_picture_takes_the_old_ones_place_and_can_be_put_back() {
    let mut w = World::with_task();
    let old = stored(&mut w, b"pixels");
    let pushes = w.pushes;
    w.written.clear();
    replace(&mut w, &old, b"edited pixels");
    // Nothing changes until it's up.
    assert_eq!(w.entry(&old)["deletedAt"], Value::Null);
    w.upload(200, b"");
    let [(call, outcome)] = w.files.as_slice() else {
        panic!("one Done: {:?}", w.files)
    };
    let done = FilesOp::Done {
        call: call.clone(),
        result: outcome.clone(),
    };
    assert_eq!(done.wrote(), [TASK]);
    assert_eq!(
        serde_json::to_value(call).unwrap(),
        json!({"call":"replace","item":TASK,"id":old,"transfer":"t2"})
    );
    let Outcome::Replaced { id } = outcome.clone() else {
        panic!("{outcome:?}")
    };
    assert_eq!(w.entry(&id)["addedAt"], w.entry(&old)["addedAt"]);
    assert_eq!(w.entry(&id)["name"], "edited.png");
    assert_eq!(w.entry(&id)["size"], 13);
    assert!(w.entry(&old)["deletedAt"].is_string());
    // In one write: never both at once, as two tiles of one picture.
    for payload in &w.written {
        let files = &payload["fields"]["attachments"];
        assert_eq!(
            files[&id].is_object(),
            files[&old]["fields"]["deletedAt"].is_string()
        );
    }
    assert_eq!(w.pushes, pushes + 1);
    assert!(w.temps().is_empty());

    w.files.clear();
    w.files_event(FilesEvent::PutBack {
        now: w.now + 120_000,
        item: TASK.into(),
        id: id.clone(),
        old: old.clone(),
    });
    assert_eq!(w.files[0].1, Outcome::Restored);
    assert_eq!(w.entry(&old)["deletedAt"], Value::Null);
    assert!(w.entry(&id)["deletedAt"].is_string());
    assert_eq!(w.pushes, pushes + 2);
}

#[cfg(feature = "screens")]
#[test]
fn an_edited_picture_that_doesnt_go_up_leaves_the_old_one() {
    let mut w = World::with_task();
    let old = stored(&mut w, b"pixels");
    let before = w.records[TASK].payload.clone();
    replace(&mut w, &old, b"edited");
    w.upload(413, br#"{"error":"file_too_large"}"#);
    assert_eq!(failed(&w.files[0].1).code, "file_too_large");
    assert_eq!(w.records[TASK].payload, before);
    // Cancelled on its way: as well.
    replace(&mut w, &old, b"edited");
    w.cancel("t2");
    w.upload(200, b"");
    w.expect_delete();
    assert_eq!(failed(w.flow_outcome()).code, "cancelled");
    assert_eq!(w.records[TASK].payload, before);
    // One the task doesn't have: nothing is read or sent.
    replace(&mut w, "gone", b"edited");
    assert_eq!(failed(w.flow_outcome()).code, "not_found");
    assert!(w.open.is_empty());
    w.files.clear();
    w.files_event(FilesEvent::PutBack {
        now: w.now,
        item: TASK.into(),
        id: "gone".into(),
        old: old.clone(),
    });
    assert_eq!(failed(&w.files[0].1).code, "not_found");
    assert_eq!(w.records[TASK].payload, before);
}

#[cfg(feature = "screens")]
#[test]
fn a_local_profiles_removed_file_goes_with_the_sweep_and_none_is_asked_of_a_server() {
    let mut w = local_with_task();
    w.attach(b"the code for the gate is 4711");
    let id = attached(&w);
    w.files.clear();
    w.files_event(FilesEvent::Remove {
        now: T0,
        item: TASK.into(),
        id: id.clone(),
    });
    assert_eq!(w.flow_outcome(), &Outcome::Removed);
    // Removed, the file stays for its Undo.
    assert!(w.disk.contains_key(&format!("{id}.local")));
    w.files.clear();
    w.now = T0 + 2 * 60 * 60 * 1000;
    w.files_event(FilesEvent::Tidy { now: w.now });
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(w.flow_outcome(), &Outcome::Tidied { deleted: 1 });
    assert!(!w.disk.contains_key(&format!("{id}.local")));
}

#[cfg(feature = "screens")]
#[test]
fn replace_and_put_back_json_shapes() {
    let event: Event = serde_json::from_value(json!({
        "feature": "files", "event": "replace", "now": 5, "item": "t", "id": "a",
        "transfer": "x", "source": "doc-1", "size": 3, "name": "a.png", "kind": "image/png"
    }))
    .unwrap();
    assert!(!format!("{event:?}").contains("a.png"), "{event:?}");
    assert!(!format!("{event:?}").contains("doc-1"), "{event:?}");
    let back: Event = serde_json::from_value(
        json!({"feature":"files","event":"putBack","now":1,"item":"t","id":"b","old":"a"}),
    )
    .unwrap();
    assert!(matches!(back, Event::Files(FilesEvent::PutBack { old, .. }) if old == "a"));
    assert_eq!(
        serde_json::to_value(Outcome::Replaced { id: "b".into() }).unwrap(),
        json!({"outcome":"replaced","id":"b"})
    );
}

#[cfg(feature = "screens")]
#[test]
fn a_local_profile_refuses_a_file_that_turns_out_over_100_mib() {
    let mut w = local_with_task();
    // A provider that doesn't know the size says 0.
    w.disk.insert(SRC.into(), vec![7; 100 * 1024 * 1024 + 1]);
    w.files_event(FilesEvent::Attach {
        now: T0,
        item: TASK.into(),
        transfer: T1.into(),
        source: FileSource(SRC.into()),
        size: 0,
        name: FileName("big.bin".into()),
        kind: String::new(),
        added_at: None,
        once: false,
    });
    assert_eq!(failed(w.outcome()).code, "too_large");
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    assert!(!w.disk.keys().any(|k| k.ends_with(".local")));
}

#[cfg(feature = "screens")]
#[test]
fn a_local_profile_refuses_a_file_over_100_mib_before_reading_it() {
    let mut w = local_with_task();
    w.files_event(FilesEvent::Attach {
        now: T0,
        item: TASK.into(),
        transfer: T1.into(),
        source: FileSource(SRC.into()),
        size: 100 * 1024 * 1024 + 1,
        name: FileName("big.bin".into()),
        kind: String::new(),
        added_at: None,
        once: false,
    });
    assert_eq!(failed(w.outcome()).code, "too_large");
    // Nothing read or written (only the temporary's name made sure of).
    assert_eq!(w.seen, [Seen::Discard("t1.sealed".into())]);
    assert!(w.disk.is_empty());
}

#[cfg(feature = "screens")]
fn backup_files(w: &mut World, fetch: bool) {
    w.files_event(FilesEvent::BackupFiles {
        now: w.now,
        transfer: "b1".into(),
        fetch,
        own: false,
    });
}

/// The files of the lists `USER` owns, which an ended trial's server copy takes along.
#[cfg(feature = "screens")]
fn own_files(w: &mut World, kind: &str, role: &str) -> (Vec<String>, u32) {
    w.meta.insert(
        "spaces".into(),
        json!([{ "id": USER, "kind": kind, "role": role, "members": 1 }]).to_string(),
    );
    w.files.clear();
    w.files_event(FilesEvent::BackupFiles {
        now: w.now,
        transfer: "h1".into(),
        fetch: true,
        own: true,
    });
    if !w.open.is_empty() {
        w.download(200, b"", None);
    }
    backed_up(w.flow_outcome())
}

// zrVb0iBW: the native app left a trial's files to the server until they were deleted there.
#[cfg(feature = "screens")]
#[test]
fn before_the_server_copy_goes_the_own_lists_files_come_down() {
    let mut w = World::with_task();
    let a = stored(&mut w, b"one");
    let sealed = w.disk.remove(&format!("{a}.kept")).unwrap();
    // Somebody else's list, and a space that isn't a list, stay on the server.
    assert_eq!(own_files(&mut w, "list", "editor"), (vec![], 0));
    assert_eq!(own_files(&mut w, "personal", "owner"), (vec![], 0));
    assert!(!w.disk.contains_key(&format!("{a}.kept")));
    assert_eq!(own_files(&mut w, "list", "owner"), (vec![a.clone()], 0));
    assert_eq!(w.disk[&format!("{a}.kept")], sealed);
}

#[cfg(feature = "screens")]
fn backed_up(outcome: &Outcome) -> (Vec<String>, u32) {
    match outcome {
        Outcome::BackupFiles { files, missing } => {
            for f in files {
                assert_eq!((f.space.as_str(), f.item.as_str()), (USER, TASK));
            }
            (files.iter().map(|f| f.id.clone()).collect(), *missing)
        }
        other => panic!("not backup files: {other:?}"),
    }
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_backup_takes_the_kept_copies_and_downloads_and_keeps_the_rest() {
    let mut w = World::with_task();
    let a = stored(&mut w, b"one");
    let b = stored(&mut w, b"two");
    let c = stored(&mut w, b"three");
    let kept_b = w.disk.remove(&format!("{b}.kept")).unwrap();
    w.disk.remove(&format!("{c}.kept"));
    backup_files(&mut w, true);
    // b and c aren't kept: downloaded one after the other, c's refused.
    let mut asked = Vec::new();
    for _ in 0..2 {
        let r = w.next();
        let Effect::Transfer(TransferOp::Download { path, file, .. }) = &r.effect else {
            panic!("not a download: {:?}", r.effect)
        };
        assert_eq!(file, "b1.sealed");
        let id = path.rsplit('/').next().unwrap().to_owned();
        let status = if id == b {
            w.disk.insert(file.clone(), kept_b.clone());
            200
        } else {
            404
        };
        asked.push(id);
        w.answer(
            r.id.unwrap(),
            Answer::Response {
                status,
                body: vec![],
            },
        );
    }
    asked.sort();
    let mut want = vec![b.clone(), c.clone()];
    want.sort();
    assert_eq!(asked, want);
    let (files, missing) = backed_up(w.flow_outcome());
    let mut files = files;
    files.sort();
    let mut have = vec![a.clone(), b.clone()];
    have.sort();
    assert_eq!((files, missing), (have, 1));
    // The download is kept for the next backup, and no temporary stays.
    assert_eq!(w.disk[&format!("{b}.kept")], kept_b);
    assert!(w.temps().is_empty(), "{:?}", w.temps());
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_backup_without_a_server_or_an_answer_takes_what_is_kept() {
    // A local profile: nothing is downloaded.
    let mut w = World::with_task();
    let a = stored(&mut w, b"one");
    let b = stored(&mut w, b"two");
    w.disk.remove(&format!("{b}.kept"));
    backup_files(&mut w, false);
    assert_eq!(backed_up(w.flow_outcome()), (vec![a], 1));
    // No answer: the rest aren't tried.
    let mut w = World::with_task();
    let a = stored(&mut w, b"one");
    let b = stored(&mut w, b"two");
    w.disk.remove(&format!("{a}.kept"));
    w.disk.remove(&format!("{b}.kept"));
    backup_files(&mut w, true);
    let r = w.next();
    w.answer(
        r.id.unwrap(),
        Answer::Failed {
            message: "offline".into(),
        },
    );
    assert_eq!(backed_up(w.flow_outcome()), (vec![], 2));
    assert!(w.temps().is_empty());
}

#[cfg(feature = "screens")]
fn restore_file(
    w: &mut World,
    id: &str,
    space: &str,
    item: &str,
    upload: bool,
    spaces: &[(&str, &str)],
) {
    w.disk.insert("r1.sealed".into(), b"sealed".to_vec());
    w.files_event(FilesEvent::RestoreBackupFile {
        now: w.now,
        transfer: "r1".into(),
        space: space.into(),
        id: id.into(),
        item: item.into(),
        upload,
        spaces: spaces
            .iter()
            .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
            .collect(),
        items: BTreeMap::new(),
    });
}

/// A task with an attachment this device doesn't keep (as after a restore's records): its id.
#[cfg(feature = "screens")]
fn with_file() -> (World, String) {
    let mut w = World::with_task();
    let id = stored(&mut w, b"one");
    w.disk.remove(&format!("{id}.kept"));
    w.uploads.clear();
    (w, id)
}

#[cfg(feature = "screens")]
fn file_restored(outcome: &Outcome) -> (bool, bool) {
    match outcome {
        Outcome::BackupFileRestored { kept, uploaded } => (*kept, *uploaded),
        other => panic!("not restored: {other:?}"),
    }
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_restored_file_is_kept_and_goes_up_to_the_list_it_became() {
    let (mut w, id) = with_file();
    // The backup's list "old" became this user's.
    restore_file(&mut w, &id, "old", TASK, true, &[("old", USER)]);
    w.upload(200, b"");
    assert_eq!(file_restored(w.flow_outcome()), (true, true));
    assert_eq!(w.disk[&format!("{id}.kept")], b"sealed");
    assert_eq!(w.uploads, vec![b"sealed".to_vec()]);
    assert!(w.temps().is_empty());
    // The server has it already: a 409 is fine.
    let (mut w, id) = with_file();
    restore_file(&mut w, &id, USER, TASK, true, &[]);
    w.upload(409, b"");
    assert_eq!(file_restored(w.flow_outcome()), (true, true));
    // A local profile only keeps it.
    let (mut w, id) = with_file();
    restore_file(&mut w, &id, USER, TASK, false, &[]);
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(file_restored(w.flow_outcome()), (true, false));
    assert_eq!(w.disk[&format!("{id}.kept")], b"sealed");
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_restored_file_goes_along_with_its_task_to_another_list() {
    // The restore's sync moved the task: the backup knows it under its old id, in its old list.
    let old = "00000000-0000-4000-8000-0000000000aa";
    let moved = || {
        let (mut w, id) = with_file();
        w.sync_event(SyncEvent::Write {
            now: w.now,
            record: RecordRef {
                space_id: USER.into(),
                id: TASK.into(),
                key_id: "master".into(),
            },
            fields: obj(json!({ "formerIds": [old] })),
        });
        w.files.clear();
        (w, id)
    };
    let (mut w, id) = moved();
    restore_file(&mut w, &id, "old", old, true, &[]);
    w.expect_missing(&[&id]);
    w.upload(200, b"");
    assert_eq!(file_restored(w.flow_outcome()), (true, true));
    assert_eq!(w.disk[&format!("{id}.kept")], b"sealed");
    assert_eq!(w.uploads, vec![b"sealed".to_vec()]);
    assert!(w.temps().is_empty());
    // The server has it there already: nothing goes up.
    let (mut w, id) = moved();
    restore_file(&mut w, &id, "old", old, true, &[]);
    w.expect_missing(&[]);
    assert_eq!(file_restored(w.flow_outcome()), (true, true));
    assert!(w.uploads.is_empty());
    // Offline it's kept for the next sync (`RestoreFiles`).
    let (mut w, id) = moved();
    restore_file(&mut w, &id, "old", old, false, &[]);
    assert_eq!(file_restored(w.flow_outcome()), (true, false));
    assert_eq!(w.disk[&format!("{id}.kept")], b"sealed");
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_file_a_restore_could_not_upload_goes_up_after_a_later_sync() {
    // Attached just before the backup, so nothing about its age puts it on the list (VYhfcewm).
    // Offline, refused, and with trouble at the server: the last answer (0: not even tried).
    // Or cancelled in between.
    for (status, waits, cancel) in [
        (0, vec![], false),
        (413, vec![], false),
        (503, vec![1_000, 4_000, 15_000], false),
        (503, vec![1_000], true),
    ] {
        let (mut w, id) = with_file();
        restore_file(&mut w, &id, USER, TASK, status != 0, &[]);
        for ms in waits {
            w.upload(status, b"");
            if cancel {
                w.cancel("r1");
            }
            w.wait(ms);
        }
        if status != 0 && !cancel {
            w.upload(status, b"");
        }
        w.flow_outcome();
        w.files.clear();
        w.uploads.clear();
        w.restore_files();
        w.expect_missing(&[&id]);
        w.upload(204, b"");
        assert_eq!(restored(w.flow_outcome()), (1, 0), "{status}");
        assert_eq!(w.uploads, vec![b"sealed".to_vec()]);
        // Once.
        w.files.clear();
        w.restore_files();
        assert!(w.open.is_empty(), "{:?}", w.open);
    }
    // One that went up isn't looked for.
    let (mut w, id) = with_file();
    restore_file(&mut w, &id, USER, TASK, true, &[]);
    w.upload(200, b"");
    w.files.clear();
    w.restore_files();
    assert!(w.open.is_empty(), "{:?}", w.open);
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_restore_leaves_the_copy_kept_here_and_uploads_that_one() {
    // A damaged or altered zip must not replace the good copy: in a local profile it's the
    // only one.
    for upload in [false, true] {
        let mut w = World::with_task();
        let id = stored(&mut w, b"one");
        let kept = format!("{id}.kept");
        let good = w.disk[&kept].clone();
        w.uploads.clear();
        restore_file(&mut w, &id, USER, TASK, upload, &[]);
        if upload {
            w.upload(409, b"");
            assert_eq!(w.uploads, vec![good.clone()]);
        }
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert_eq!(file_restored(w.flow_outcome()), (true, upload));
        assert_eq!(w.disk[&kept], good);
        assert!(w.temps().is_empty(), "{:?}", w.temps());
    }
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_file_of_no_restored_task_is_discarded_and_a_refused_one_fails_kept() {
    let other = "00000000-0000-4000-8000-0000000000ff";
    // Not that list, not a task here, and a task here that has no such file.
    for case in 0..3 {
        let (mut w, real) = with_file();
        let unknown = "00000000-0000-4000-8000-0000000000fe".to_owned();
        let (id, space, item) = match case {
            0 => (real, "other", TASK),
            1 => (real, USER, other),
            _ => (unknown, USER, TASK),
        };
        restore_file(&mut w, &id, space, item, true, &[]);
        assert!(w.open.is_empty(), "{:?}", w.open);
        assert_eq!(file_restored(w.flow_outcome()), (false, false));
        assert!(!w.disk.contains_key(&format!("{id}.kept")));
        assert!(w.temps().is_empty());
    }
    let (mut w, id) = with_file();
    restore_file(&mut w, &id, USER, TASK, true, &[]);
    w.upload(413, br#"{"error":"quota"}"#);
    assert_eq!(failed(w.flow_outcome()).code, "quota");
    assert_eq!(w.disk[&format!("{id}.kept")], b"sealed");
}

// @feature:backup.include-attachments
#[cfg(feature = "screens")]
#[test]
fn a_file_added_on_a_profile_without_a_server_comes_back_after_a_backup_and_a_restore() {
    let mut w = local_with_task();
    let data = bytes(2 * READ_MAX + 5);
    w.attach(&data);
    let id = attached(&w);
    let stored = format!("{id}.local");
    let key = w.entry(&id)["key"].as_str().unwrap().to_owned();
    // The backup takes the stored copy, the only one there is, and asks no server.
    w.files.clear();
    backup_files(&mut w, false);
    let Outcome::BackupFiles { files, missing } = w.flow_outcome().clone() else {
        panic!("not backup files")
    };
    assert_eq!(missing, 0);
    assert_eq!(files.len(), 1);
    assert_eq!(
        (files[0].id.as_str(), files[0].file.as_str()),
        (id.as_str(), stored.as_str())
    );
    assert!(w.open.is_empty(), "{:?}", w.open);
    let zipped = w.disk[&stored].clone();
    // The phone loses it (a new phone with the records restored); the zip's copy comes back.
    w.disk.remove(&stored);
    w.files.clear();
    w.disk.insert("r1.sealed".into(), zipped.clone());
    w.files_event(FilesEvent::RestoreBackupFile {
        now: w.now,
        transfer: "r1".into(),
        space: USER.into(),
        id: id.clone(),
        item: TASK.into(),
        upload: false,
        spaces: BTreeMap::new(),
        items: BTreeMap::new(),
    });
    assert_eq!(file_restored(w.flow_outcome()), (true, false));
    // Stored where a profile without a server keeps it, not in the cache, and nothing went up.
    assert_eq!(w.disk[&stored], zipped);
    assert!(!w.disk.contains_key(&format!("{id}.kept")));
    assert!(w.uploads.is_empty());
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert!(w.temps().is_empty(), "{:?}", w.temps());
    // Nor is it noted to go up later, whatever the shell asks for: there's no server to look on.
    w.files.clear();
    restore_file(&mut w, &id, USER, TASK, true, &[]);
    assert_eq!(file_restored(w.flow_outcome()), (true, false));
    assert!(w.uploads.is_empty() && w.open.is_empty(), "{:?}", w.open);
    assert_eq!(w.meta.get("filesToCheck"), None);
    // It opens as it was.
    w.files.clear();
    w.open_file(&id, "t2");
    assert!(w.open.is_empty(), "{:?}", w.open);
    let (file, ..) = opened(&w);
    assert!(w.disk[&file] == data);
    assert_eq!(decrypt_file(&w.disk[&stored], &key).unwrap(), data);
}

/// A profile's attachments moved into the account: the records are here, the sealed copies still
/// `"<id>.local"`, the only ones, and the server has none.
#[cfg(feature = "screens")]
fn moved_in(files: &[&[u8]]) -> (World, Vec<String>) {
    let mut w = World::with_task();
    let mut ids = Vec::new();
    for data in files {
        let id = stored(&mut w, data);
        let sealed = w.disk.remove(&format!("{id}.kept")).unwrap();
        w.disk.insert(format!("{id}.local"), sealed);
        ids.push(id);
    }
    w.server.clear();
    w.uploads.clear();
    w.meta.insert("pulledAll".into(), "1".into());
    (w, ids)
}

#[cfg(feature = "screens")]
fn move_files(w: &mut World, ids: &[String]) {
    w.files.clear();
    w.files_event(FilesEvent::MoveFiles {
        now: w.now,
        transfer: "m".into(),
        files: ids.to_vec(),
    });
}

#[cfg(feature = "screens")]
fn files_moved(w: &World) -> (u32, u32) {
    match w.flow_outcome() {
        Outcome::FilesMoved { uploaded, left } => (*uploaded, *left),
        other => panic!("not moved: {other:?}"),
    }
}

/// A moved file whose task is here but not opened yet (its list's key hasn't come) isn't taken for
/// one no task has, or its only copy would go: it's `left`, and the other files still go up.
// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn a_moved_file_whose_task_is_not_opened_yet_is_left() {
    const OTHER: &str = "00000000-0000-4000-8000-0000000000fd";
    let (mut w, ids) = moved_in(&[b"one", b"two"]);
    // The second file's task is another one, not opened yet.
    let mut other = w.records[TASK].clone();
    other.id = OTHER.into();
    other.payload = None;
    other.dirty = false;
    let task = w.records.get_mut(TASK).unwrap().payload.as_mut().unwrap();
    task["fields"]["attachments"]
        .as_object_mut()
        .unwrap()
        .remove(&ids[1])
        .unwrap();
    w.records.insert(OTHER.into(), other);
    move_files(&mut w, &ids);
    w.expect_missing(&[&ids[0]]);
    w.upload(200, b"");
    w.expect_missing(&[]);
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(files_moved(&w), (1, 1));
    // Opened, and it has none of them: nothing is left.
    let opened = w.records[TASK].payload.clone();
    let other = w.records.get_mut(OTHER).unwrap();
    other.payload = opened;
    other.payload.as_mut().unwrap()["fields"]["attachments"] = json!({});
    move_files(&mut w, &ids);
    w.expect_missing(&[]);
    w.expect_missing(&[]);
    assert_eq!(files_moved(&w), (0, 0));
}

/// Start syncing with attachments (a1jkqT0O): each stored copy goes up as it is, and it's over
/// only when the server says it has them all. The copies stay for the shell to remove.
// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn a_moved_profiles_files_go_up_from_their_stored_copies_byte_for_byte() {
    let data = bytes(2 * READ_MAX + 5);
    let (mut w, mut ids) = moved_in(&[&data, b"two"]);
    let (a, b) = (ids[0].clone(), ids[1].clone());
    let before = w.disk.clone();
    // One no task has any more: nothing to send.
    ids.push("00000000-0000-4000-8000-0000000000fe".into());
    move_files(&mut w, &ids);
    w.expect_missing(&[&a, &b]);
    w.upload(200, b"");
    w.upload(200, b"");
    w.expect_missing(&[]);
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(files_moved(&w), (2, 0));
    assert_eq!(w.disk, before);
    let key = w.entry(&a)["key"].as_str().unwrap().to_owned();
    let there = &w.server[&format!("/spaces/{USER}/files/{a}")];
    assert_eq!(decrypt_file(there, &key).unwrap(), data);
    // Again: the server has them all, nothing goes up twice.
    w.uploads.clear();
    move_files(&mut w, &ids);
    w.expect_missing(&[]);
    w.expect_missing(&[]);
    assert_eq!(files_moved(&w), (0, 0));
    assert!(w.uploads.is_empty());
}

// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn a_moved_file_the_server_lacks_is_left_and_the_others_still_go() {
    // Over the quota, and a copy that's gone from the disk.
    let (mut w, ids) = moved_in(&[b"one", b"two"]);
    let (a, b) = (ids[0].as_str(), ids[1].as_str());
    move_files(&mut w, &ids);
    w.expect_missing(&[a, b]);
    w.upload(413, br#"{"error":"quota"}"#);
    w.upload(200, b"");
    w.expect_missing(&[a]);
    assert_eq!(files_moved(&w), (1, 1));
    assert!(w.disk.contains_key(&format!("{a}.local")));

    let (mut w, ids) = moved_in(&[b"one"]);
    move_files(&mut w, &ids);
    w.expect_missing(&[&ids[0]]);
    let r = w.next();
    let message = "upload: no file".into();
    w.answer(r.id.unwrap(), Answer::FileFailed { message });
    w.expect_missing(&[&ids[0]]);
    assert_eq!(files_moved(&w), (0, 1));

    // Uploaded, but the server's own list doesn't have it: not taken for there.
    let (mut w, ids) = moved_in(&[b"one"]);
    move_files(&mut w, &ids);
    w.expect_missing(&[&ids[0]]);
    w.upload(409, b"");
    w.expect_missing(&[&ids[0]]);
    assert_eq!(files_moved(&w), (0, 1));
}

// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn moving_files_without_an_answer_or_with_sync_paused_stops_with_all_kept() {
    let (mut w, ids) = moved_in(&[b"one", b"two"]);
    let before = w.disk.clone();
    move_files(&mut w, &ids);
    let r = w.next();
    let message = "offline".into();
    w.answer(r.id.unwrap(), Answer::Failed { message });
    assert_eq!(failed(w.flow_outcome()).code, "unreachable");
    move_files(&mut w, &ids);
    w.expect_missing(&[&ids[0], &ids[1]]);
    w.upload(402, b"");
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(failed(w.flow_outcome()).code, "sync_paused");
    assert_eq!(w.disk, before);
    // In a profile without a server nothing is sent.
    let mut w = local_with_task();
    move_files(&mut w, &ids);
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(failed(w.flow_outcome()).code, "local");
}

/// On a device whose account isn't all here yet, a file whose task is still to come isn't taken
/// for one no task has (its only copy would go).
// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn moving_files_waits_for_the_whole_account() {
    let (mut w, ids) = moved_in(&[b"one"]);
    w.meta.remove("pulledAll");
    move_files(&mut w, &ids);
    assert!(w.open.is_empty(), "{:?}", w.open);
    assert_eq!(failed(w.flow_outcome()).code, "not_pulled");
}

/// Until it's uploaded, a moved file opens from its stored copy, and a backup takes that one.
// @feature:sync.start
#[cfg(feature = "screens")]
#[test]
fn a_moved_file_not_uploaded_yet_opens_from_its_stored_copy() {
    let data = bytes(READ_MAX + 9);
    let (mut w, ids) = moved_in(&[&data]);
    w.open_file(&ids[0], "t2");
    w.download(404, br#"{"error":"not_found"}"#, None);
    let (file, ..) = opened(&w);
    assert!(w.disk[&file] == data);
    let kept = format!("{}.local", ids[0]);
    assert!(w.disk.contains_key(&kept));
    w.files.clear();
    backup_files(&mut w, true);
    assert!(w.open.is_empty(), "{:?}", w.open);
    let Outcome::BackupFiles { files, missing } = w.flow_outcome() else {
        panic!("not backup files")
    };
    assert_eq!((files[0].file.as_str(), *missing), (kept.as_str(), 0));
}
