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
    Call, Event as FilesEvent, FileName, FileSource, FilesOp, MovedTask, Outcome, failure_of,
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
    now: i64,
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
            now: T0,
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
            path.starts_with(&format!("/spaces/{USER}/files/")),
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
            StorageOp::All | StorageOp::Tagged { .. } => records(&|_| true),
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
            StorageOp::RemoveUnchanged { .. } => Answer::Ids { ids: vec![] },
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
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
    });
    w.upload(200, b"");
    let id = attached(&w);
    assert_eq!(w.entry(&id)["addedAt"], AT);
    #[cfg(feature = "screens")]
    {
        use ensydo_kernel::view::{Record, ViewOptions, project};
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
        };
        let card = ensydo_core::screens::task::build(&view, &cx, TASK).unwrap();
        assert_eq!(card.attachments.len(), 1);
        assert_eq!(card.attachments[0].id, id);
        assert_eq!(card.attachments[0].added_at.as_deref(), Some(AT));
    }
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
fn a_5xx_counts_as_failed_and_keeps_the_mark() {
    let mut w = World::with_task();
    let id = lost(&mut w, b"abc");
    w.restore_files();
    w.expect_missing(&[&id]);
    // The upload's own tries, then it counts as failed and the mark stays.
    for ms in [1_000, 4_000, 15_000] {
        w.upload(503, b"");
        w.wait(ms);
    }
    w.upload(503, b"");
    assert_eq!(restored(w.flow_outcome()), (0, 1));
    assert!(w.after_restart());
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
