//! The attachment flows of the core (`features::files`) against the real server: a file goes up
//! from one phone and comes down on another, moves with its task into another list, and the
//! server's refusals come back as codes. Needs `TEST_DATABASE_URL`; without it every test
//! passes doing nothing.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::sync::LazyLock;

use common::{Account, Clock, OsRandom, Phone, Server, random32, remove_dir, store_dir};
use ensydo_core::features::account::Outcome as AccountOutcome;
use ensydo_core::features::files::{
    Event as FilesEvent, FileName, FileSource, FileText, FilesOp, Outcome,
};
use ensydo_core::{Effect, Event};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::random::Random;
use ensydo_kernel::repo::items::create_item;
use ensydo_kernel::repo::lists::create_list;
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::transport::{
    Body, FileRef, FileTransport, HttpRequest, Transport, TransportError, forget_request,
    pull_request, push_request, sync_answer,
};
use ensydo_server::auth::new_token;
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const TASK: &str = "00000000-0000-4000-8000-000000000001";

static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));

impl Phone {
    /// Signs up, opens the engine and writes the task (synced when `push`).
    fn sign_up_as(&mut self, server: &Server, name: &str) {
        let out = self.sign_up(server, &email(name), &PW);
        assert!(
            matches!(out, AccountOutcome::SignedIn { .. }),
            "sign-up failed"
        );
    }

    fn open_engine(&mut self, server: &Server) {
        assert_eq!(self.open(server), None);
    }

    fn sync_ok(&mut self, server: &Server) {
        assert_eq!(self.sync(server), None);
    }

    fn write_task(&mut self, server: &Server) {
        let fields = json!({ "title": "Gate", "order": "a0" });
        assert_eq!(self.write(server, TASK, fields), None);
    }

    /// A files event; its one outcome.
    fn files(&mut self, server: &Server, event: FilesEvent) -> Outcome {
        self.files_ops.clear();
        self.run(server, Event::Files(event));
        let mut done = Vec::new();
        for op in std::mem::take(&mut self.files_ops) {
            match op {
                FilesOp::Done { result, .. } => done.push(result),
                FilesOp::Progress { .. } => {}
            }
        }
        assert_eq!(done.len(), 1, "exactly one Done: {done:?}");
        done.remove(0)
    }

    /// Attaches `data`, which the phone's "picker" put on its disk as `picked-<time>`.
    fn attach(&mut self, server: &Server, item: &str, name: &str, data: &[u8]) -> Outcome {
        let now = self.clock.tick();
        let source = format!("picked-{now}");
        self.disk.insert(source.clone(), data.to_vec());
        let outcome = self.files(
            server,
            FilesEvent::Attach {
                now,
                item: item.to_owned(),
                transfer: format!("t{now}"),
                source: FileSource(source),
                size: data.len() as u64,
                name: FileName(name.to_owned()),
                kind: String::new(),
                added_at: None,
                once: false,
            },
        );
        self.assert_no_temporaries();
        outcome
    }

    /// Opens an attachment and takes the plaintext file the core made (the shell's to move or
    /// discard): its name, type and bytes.
    fn open_file(&mut self, server: &Server, item: &str, id: &str) -> Outcome {
        let now = self.clock.tick();
        let outcome = self.files(
            server,
            FilesEvent::Open {
                now,
                item: item.to_owned(),
                id: id.to_owned(),
                transfer: format!("t{now}"),
            },
        );
        self.assert_no_sealed();
        outcome
    }

    /// The plaintext of an opened file, taken off the disk.
    fn take_plain(&mut self, file: &str) -> Vec<u8> {
        self.disk.remove(file).unwrap()
    }

    /// No temporary of the core is left (the picked files stay: they are the user's).
    fn assert_no_temporaries(&self) {
        let temps: Vec<_> = self
            .disk
            .keys()
            .filter(|k| k.ends_with(".sealed") || k.ends_with(".plain"))
            .collect();
        assert!(temps.is_empty(), "{temps:?}");
    }

    fn assert_no_sealed(&self) {
        let sealed: Vec<_> = self
            .disk
            .keys()
            .filter(|k| k.ends_with(".sealed"))
            .collect();
        assert!(sealed.is_empty(), "{sealed:?}");
    }

    /// The ids of a record's attachments, removed ones too.
    fn attachment_ids(&self, item: &str) -> Vec<String> {
        let record = self.store.get(item).unwrap().unwrap();
        let entries = &record.payload.unwrap()["fields"]["attachments"];
        entries
            .as_object()
            .map(|e| e.keys().cloned().collect())
            .unwrap_or_default()
    }

    fn assert_no_warnings(&self) {
        assert!(self.warnings.is_empty(), "{:?}", self.warnings);
    }
}

fn obj(value: Value) -> Obj {
    match value {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

fn email(name: &str) -> String {
    format!("{name}@example.test")
}

#[expect(
    clippy::disallowed_methods,
    reason = "the test reads the server's files, as an operator would"
)]
/// The bytes of every file the server keeps under `dir`.
fn stored_files(dir: &std::path::Path) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            out.extend(stored_files(&path));
        } else {
            out.push(std::fs::read(path).unwrap());
        }
    }
    out
}

fn attached(outcome: Outcome) -> String {
    match outcome {
        Outcome::Attached { id } => id,
        other => panic!("not attached: {other:?}"),
    }
}

/// An opened file's name, type and the plaintext bytes, which this takes off the phone's disk.
fn opened(phone: &mut Phone, outcome: Outcome) -> (String, String, Vec<u8>) {
    match outcome {
        Outcome::Opened {
            file,
            name,
            kind,
            size,
        } => {
            let data = phone.take_plain(&file);
            assert_eq!(data.len() as u64, size);
            (name.0, kind, data)
        }
        other => panic!("not opened: {other:?}"),
    }
}

fn failed(outcome: &Outcome) -> (&str, Option<u16>) {
    match outcome {
        Outcome::Failed(f) => (f.code.as_str(), f.status),
        other => panic!("not failed: {other:?}"),
    }
}

/// A phone that signed up, opened and wrote a task (synced when `push`).
fn signed_up(server: &Server, clock: &Clock, name: &str, push: bool) -> Phone {
    let mut phone = Phone::new(clock, name);
    phone.sign_up_as(server, name);
    phone.open_engine(server);
    phone.write_task(server);
    if push {
        phone.sync_ok(server);
    }
    phone
}

#[test]
fn a_file_goes_up_and_comes_down_on_another_phone() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let secret = b"the code for the gate is 4711".repeat(3000);
    let id = attached(ana.attach(&server, TASK, "gate.txt", &secret));
    ana.sync_ok(&server);
    // The server keeps the file, and never its content.
    assert_eq!(server.count("select count(*) from files"), 1);
    let stored = stored_files(server.files_dir());
    assert_eq!(stored.len(), 1);
    assert!(
        !stored[0].windows(10).any(|w| w == b"the code f"),
        "the server holds the plaintext"
    );

    let mut laptop = Phone::new(&clock, "laptop");
    let signed = laptop.sign_in(&server, &email("ana"), &PW);
    assert!(matches!(signed, AccountOutcome::SignedIn { .. }));
    assert_eq!(laptop.open(&server), None);
    assert_eq!(laptop.sync(&server), None);
    let outcome = laptop.open_file(&server, TASK, &id);
    let (name, kind, data) = opened(&mut laptop, outcome);
    assert_eq!((name.as_str(), kind.as_str()), ("gate.txt", "text/plain"));
    assert!(data == secret, "the file came down changed");

    // A file that isn't there: a code, not a crash.
    let outcome = laptop.open_file(&server, TASK, "no-such-file");
    assert_eq!(failed(&outcome), ("not_found", None));
    assert!(ana.waits.is_empty() && laptop.waits.is_empty());
    ana.assert_no_warnings();
    laptop.assert_no_warnings();
}

impl Phone {
    fn remove(&mut self, server: &Server, id: &str) -> Outcome {
        let now = self.clock.tick();
        self.files(
            server,
            FilesEvent::Remove {
                now,
                item: TASK.to_owned(),
                id: id.to_owned(),
            },
        )
    }

    fn tidy(&mut self, server: &Server) -> Outcome {
        let now = self.clock.tick();
        self.files(server, FilesEvent::Tidy { now })
    }
}

#[test]
fn removing_and_restoring() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let id = attached(ana.attach(&server, TASK, "a.txt", b"abc"));
    assert_eq!(ana.remove(&server, &id), Outcome::Removed);
    // Its file stays, so that a restore has something to open.
    assert_eq!(server.count("select count(*) from files"), 1);
    let record = ana.store.get(TASK).unwrap().unwrap().payload.unwrap();
    assert!(record["fields"]["attachments"][&id]["fields"]["deletedAt"].is_string());

    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::Restore {
            now,
            item: TASK.to_owned(),
            id: id.clone(),
        },
    );
    assert_eq!(outcome, Outcome::Restored);
    let record = ana.store.get(TASK).unwrap().unwrap().payload.unwrap();
    assert!(record["fields"]["attachments"][&id]["fields"]["deletedAt"].is_null());
    let outcome = ana.open_file(&server, TASK, &id);
    let (name, _, data) = opened(&mut ana, outcome);
    assert_eq!((name.as_str(), data.as_slice()), ("a.txt", &b"abc"[..]));
    ana.assert_no_warnings();
}

#[test]
fn a_files_text_reaches_the_other_phone() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let id = attached(ana.attach(&server, TASK, "receipt.png", b"png"));
    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::SetText {
            now,
            item: TASK.to_owned(),
            id: id.clone(),
            text: FileText("Die   Quittung\r\nvom Mai ".into()),
            text_v: 2,
            mark: false,
        },
    );
    assert_eq!(
        outcome,
        Outcome::TextSet {
            text: FileText("Die Quittung\nvom Mai".into())
        }
    );
    ana.sync_ok(&server);

    let mut laptop = Phone::new(&clock, "laptop");
    let signed = laptop.sign_in(&server, &email("ana"), &PW);
    assert!(matches!(signed, AccountOutcome::SignedIn { .. }));
    assert_eq!(laptop.open(&server), None);
    assert_eq!(laptop.sync(&server), None);
    let record = laptop.store.get(TASK).unwrap().unwrap().payload.unwrap();
    let entry = &record["fields"]["attachments"][&id]["fields"];
    assert_eq!(entry["text"], "Die Quittung\nvom Mai");
    assert_eq!(entry["textV"].as_f64(), Some(2.0));
    ana.assert_no_warnings();
    laptop.assert_no_warnings();
}

#[test]
fn tidy_deletes_removed_files_only_after_the_hold() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let id = attached(ana.attach(&server, TASK, "a.txt", b"abc"));
    ana.sync_ok(&server);
    assert_eq!(ana.remove(&server, &id), Outcome::Removed);
    // Within the hour (the kernel's `REMOVED_GRACE_MS`): nothing.
    assert_eq!(ana.tidy(&server), Outcome::Tidied { deleted: 0 });
    clock.advance(59 * 60 * 1000);
    assert_eq!(ana.tidy(&server), Outcome::Tidied { deleted: 0 });
    assert_eq!(server.count("select count(*) from files"), 1);
    // Past it: the file goes.
    clock.advance(2 * 60 * 1000);
    assert_eq!(ana.tidy(&server), Outcome::Tidied { deleted: 1 });
    assert_eq!(server.count("select count(*) from files"), 0);
    ana.assert_no_warnings();
}

#[test]
fn removing_or_restoring_an_unknown_attachment_is_not_found() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let outcome = ana.remove(&server, "no-such-file");
    assert_eq!(failed(&outcome), ("not_found", None));
    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::Restore {
            now,
            item: TASK.to_owned(),
            id: "no-such-file".to_owned(),
        },
    );
    assert_eq!(failed(&outcome), ("not_found", None));
    assert!(ana.attachment_ids(TASK).is_empty());
    ana.assert_no_warnings();
}

/// A kernel engine's transport over HTTP, without file storage: it only makes lists here.
struct Net<'a> {
    server: &'a Server,
    token: String,
}

/// No file storage: a type with no values.
enum NoFiles {}

impl FileTransport for NoFiles {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        match *self {}
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        match *self {}
    }
}

impl Net<'_> {
    async fn sync<T: serde::de::DeserializeOwned>(
        &self,
        request: Result<HttpRequest, ensydo_types::wire::WireError>,
    ) -> Result<T, TransportError> {
        let request = request.map_err(|e| TransportError::Other(e.to_string()))?;
        let body = match request.body {
            Body::Bytes(b) => b,
            Body::Text(t) => t.into_bytes(),
            Body::None => Vec::new(),
        };
        let mut headers: Vec<(String, String)> = request
            .headers
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect();
        headers.push(("authorization".into(), format!("Bearer {}", self.token)));
        let (status, body) = self
            .server
            .send_async(
                request.method.as_str(),
                &format!("/api{}", request.path),
                &headers,
                body,
            )
            .await
            .map_err(TransportError::Network)?;
        sync_answer(status, &body)
    }
}

impl Transport for Net<'_> {
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
        pushed: &[String],
    ) -> Result<PullResponse, TransportError> {
        self.sync(pull_request(cursors, epoch, pushed)).await
    }
    async fn push(&self, request: &PushRequest) -> Result<PushResponse, TransportError> {
        self.sync(push_request(request)).await
    }
    async fn forget(
        &self,
        request: &ForgetRequest,
    ) -> Option<Result<ForgetResponse, TransportError>> {
        Some(self.sync(forget_request(request)).await)
    }
    type Files = NoFiles;
    fn files(&self) -> Option<&NoFiles> {
        None
    }
}

struct Quiet(Clock);

impl Shell for Quiet {
    fn wall(&self) -> i64 {
        self.0.tick()
    }
    fn fill_random(&self, dest: &mut [u8]) {
        OsRandom.fill(dest);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, message: &str) {
        panic!("the kernel engine warned: {message}");
    }
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        Ok(())
    }
    async fn pause_for_page(&self) {}
}

/// Makes a list (with a task in it, so the server knows the list) as the same account on a
/// kernel engine: the core has no event that creates lists. Returns the list's id.
fn list_made_elsewhere(server: &Server, clock: &Clock, account: &Account) -> String {
    let (token, master) = server.log_in(account);
    let dir = store_dir("lists");
    let key = LocalKey::new_stored(&mut OsRandom);
    let store = SqliteStore::open(
        dir.join("store.db").to_str().unwrap(),
        LocalKey::from_stored(&key).unwrap(),
        &Zeroizing::new(random32()),
    )
    .unwrap();
    let options = Options {
        user_id: account.user_id.clone(),
        master_key: Some(master),
        history_hold_ms: None,
        via: None,
    };
    let net = Net { server, token };
    let list = server.rt.block_on(async {
        let engine = SyncEngine::create(store, net, Quiet(clock.clone()), options)
            .await
            .unwrap();
        let values =
            obj(json!({ "name": "Garage", "order": "a1", "inbox": false, "forRoutine": false }));
        let list = create_list(&engine, &values, None).await.unwrap();
        let task = obj(json!({ "title": "Tyres", "order": "a0" }));
        create_item(&engine, &list, &task, None).await.unwrap();
        engine.sync().await.unwrap();
        list
    });
    remove_dir(&dir);
    list
}

#[test]
fn moving_a_task_takes_its_files_along() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let secret = b"spare key under the third flowerpot".repeat(50);
    attached(ana.attach(&server, TASK, "key.txt", &secret));
    ana.sync_ok(&server);

    let account = Account::of(&email("ana"), &PW, &ana.user_id);
    let list = list_made_elsewhere(&server, &clock, &account);
    // The list's key comes with the next sync.
    ana.sync_ok(&server);

    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::MoveItem {
            now,
            item: TASK.to_owned(),
            to_list: list.clone(),
            parent: None,
            members: None,
        },
    );
    let Outcome::Moved { id: moved, .. } = outcome else {
        panic!("not moved: {outcome:?}")
    };
    assert_ne!(moved, TASK);
    ana.sync_ok(&server);

    // The copy has the file, in the new list.
    let ids = ana.attachment_ids(&moved);
    assert_eq!(ids.len(), 1, "{ids:?}");
    let outcome = ana.open_file(&server, &moved, &ids[0]);
    let (name, _, data) = opened(&mut ana, outcome);
    assert_eq!(name, "key.txt");
    assert!(data == secret, "the moved file differs");
    assert_eq!(
        server.count(&format!(
            "select count(*) from files where space_id = '{list}'"
        )),
        1
    );
    // Its original is gone.
    assert!(
        ana.store
            .get(TASK)
            .unwrap()
            .is_none_or(|r| r.payload.is_none())
    );
    ana.assert_no_warnings();
}

#[test]
fn a_file_over_the_quota_is_refused_with_its_code() {
    let Some(server) = Server::start_with(&[("ENSYDO_QUOTA_MB", "0.002")]) else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let outcome = ana.attach(&server, TASK, "big.bin", &[7; 8_000]);
    assert_eq!(failed(&outcome), ("quota", Some(413)));
    // Refused for good: no wait, nothing stored, nothing recorded.
    assert!(ana.waits.is_empty(), "{:?}", ana.waits);
    assert_eq!(server.count("select count(*) from files"), 0);
    assert!(ana.attachment_ids(TASK).is_empty());
    // A small one still fits.
    attached(ana.attach(&server, TASK, "small.bin", &[7; 100]));
    ana.assert_no_warnings();
}

#[test]
fn a_file_over_the_size_limit_is_refused_with_its_code() {
    let Some(server) = Server::start_with(&[("ENSYDO_MAX_FILE_MB", "0.002")]) else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let outcome = ana.attach(&server, TASK, "big.bin", &[7; 8_000]);
    assert_eq!(failed(&outcome), ("too_large", Some(413)));
    assert!(ana.waits.is_empty(), "{:?}", ana.waits);
    assert_eq!(server.count("select count(*) from files"), 0);
    ana.assert_no_warnings();
}

#[test]
fn a_server_that_is_down_is_waited_for_then_unreachable() {
    let Some(mut server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    server.down();
    let outcome = ana.attach(&server, TASK, "a.txt", b"abc");
    assert_eq!(failed(&outcome), ("unreachable", None));
    assert_eq!(ana.waits, [1_000, 4_000, 15_000]);
    // The task has no attachment, and the server comes back to take one.
    assert!(ana.attachment_ids(TASK).is_empty());
    server.up();
    attached(ana.attach(&server, TASK, "a.txt", b"abc"));
}

/// The tests' own server: its port isn't given to another test's server or connection while it's
/// down, or it couldn't come back.
#[test]
fn a_server_that_is_down_keeps_its_port() {
    let Some(mut server) = Server::start() else {
        return;
    };
    server.down();
    // Without address reuse, as a connection or a new listener gets a port from the system.
    let taken = tokio::net::TcpSocket::new_v4().unwrap().bind(server.addr());
    assert_eq!(
        taken.unwrap_err().kind(),
        std::io::ErrorKind::AddrInUse,
        "someone else got the port"
    );
    server.up();
}

/// Random bytes, as a user's photo or archive.
fn random_bytes(n: usize) -> Vec<u8> {
    let mut data = vec![0; n];
    OsRandom.fill(&mut data);
    data
}

/// The `key` of an attachment's entry on the phone's task.
fn entry_key(phone: &Phone, id: &str) -> String {
    let record = phone.store.get(TASK).unwrap().unwrap();
    record.payload.unwrap()["fields"]["attachments"][id]["fields"]["key"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[test]
fn a_big_random_file_attaches_streamed_and_opens_byte_identical() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let data = random_bytes(3 * 1024 * 1024 + 512 * 1024 + 7);
    let id = attached(ana.attach(&server, TASK, "photo.bin", &data));
    ana.sync_ok(&server);
    let outcome = ana.open_file(&server, TASK, &id);
    let (name, _, got) = opened(&mut ana, outcome);
    assert_eq!(name, "photo.bin");
    assert!(got == data, "the file came back changed");
    // The entry records the size the core counted.
    let record = ana.store.get(TASK).unwrap().unwrap().payload.unwrap();
    assert_eq!(
        record["fields"]["attachments"][&id]["fields"]["size"],
        data.len()
    );
    ana.assert_no_temporaries();
    ana.assert_no_warnings();
}

#[test]
fn what_the_server_stores_opens_with_the_webs_decrypt() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let data = random_bytes(200_000);
    let id = attached(ana.attach(&server, TASK, "a.bin", &data));
    let stored = stored_files(server.files_dir());
    assert_eq!(stored.len(), 1);
    // `decryptFile`, as the web runs it, on the bytes the server holds.
    let plain = ensydo_kernel::files::decrypt_file(&stored[0], &entry_key(&ana, &id)).unwrap();
    assert!(plain == data);
}

/// Hands out the given bytes first, then the OS's.
struct KeyFirst(Vec<u8>);

impl Random for KeyFirst {
    fn fill(&mut self, dest: &mut [u8]) {
        let n = dest.len().min(self.0.len());
        let rest = self.0.split_off(n);
        dest[..n].copy_from_slice(&self.0);
        self.0 = rest;
        OsRandom.fill(&mut dest[n..]);
    }
}

#[test]
fn a_file_the_web_sealed_opens_with_the_streaming_open() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let id = attached(ana.attach(&server, TASK, "a.bin", b"first"));
    // Put another file in its place on the server, sealed with `encrypt_file` under the
    // entry's key, as the web would have.
    let data = random_bytes(2 * 1024 * 1024 + 99);
    let key = ensydo_kernel::encoding::from_base64(&entry_key(&ana, &id)).unwrap();
    let sealed = ensydo_kernel::files::encrypt_file(&data, &mut KeyFirst(key)).unwrap();
    assert_eq!(sealed.key, entry_key(&ana, &id));
    let headers = [
        (
            "authorization".to_owned(),
            format!("Bearer {}", ana.token.clone().unwrap()),
        ),
        (
            "content-type".to_owned(),
            "application/octet-stream".to_owned(),
        ),
    ];
    let path = format!("/api/spaces/{}/files/{id}", ana.user_id);
    let (status, _) = server.send("DELETE", &path, &headers, Vec::new()).unwrap();
    assert_eq!(status, 204);
    let put = format!("{path}?item={TASK}");
    let (status, body) = server.send("PUT", &put, &headers, sealed.data).unwrap();
    assert_eq!(status, 204, "{}", String::from_utf8_lossy(&body));
    let outcome = ana.open_file(&server, TASK, &id);
    let (_, _, got) = opened(&mut ana, outcome);
    assert!(got == data);
}

#[test]
fn a_cancelled_open_leaves_nothing_on_the_disk() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let id = attached(ana.attach(&server, TASK, "a.bin", &random_bytes(100_000)));
    // Cancel before the flow's first request is answered.
    let now = clock.tick();
    let requests = ana.core.update(Event::Files(FilesEvent::Open {
        now,
        item: TASK.to_owned(),
        id,
        transfer: "x".to_owned(),
    }));
    let mut open = Vec::new();
    let mut account = Vec::new();
    ana.take(requests, &mut open, &mut account);
    let requests = ana.core.update(Event::Files(FilesEvent::Cancel {
        now,
        transfer: "x".to_owned(),
    }));
    ana.take(requests, &mut open, &mut account);
    while let Some(r) = (!open.is_empty()).then(|| open.remove(0)) {
        let answer = match r.effect {
            Effect::Storage(op) => ana.store.answer(op),
            Effect::Transfer(op) => ana.transfer(&server, op),
            other => panic!("unexpected: {other:?}"),
        };
        let next = ana.core.resolve(r.id.unwrap(), answer).unwrap();
        ana.take(next, &mut open, &mut account);
    }
    let outcomes: Vec<_> = std::mem::take(&mut ana.files_ops);
    assert!(
        outcomes.iter().any(|op| matches!(
            op,
            FilesOp::Done { result: Outcome::Failed(f), .. } if f.code == "cancelled"
        )),
        "{outcomes:?}"
    );
    ana.assert_no_temporaries();
}

#[test]
fn short_reads_in_the_middle_of_a_file_are_not_its_end() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    ana.short_reads = Some(30_000);
    for size in [0, 1, 65_536, 1 << 20, (1 << 20) + 65_537] {
        let data = random_bytes(size);
        let id = attached(ana.attach(&server, TASK, "s.bin", &data));
        let outcome = ana.open_file(&server, TASK, &id);
        let (_, _, got) = opened(&mut ana, outcome);
        assert!(got == data, "size {size}");
        ana.assert_no_temporaries();
    }
    // One byte per read, for a small file.
    ana.short_reads = Some(1);
    let id = attached(ana.attach(&server, TASK, "tiny.bin", b"tiny file"));
    let outcome = ana.open_file(&server, TASK, &id);
    assert_eq!(opened(&mut ana, outcome).2, b"tiny file");
}

#[test]
fn files_the_server_lost_go_up_again_from_the_phones_kept_copies() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let kept = random_bytes(300_000);
    let a = attached(ana.attach(&server, TASK, "kept.bin", &kept));
    let b = attached(ana.attach(&server, TASK, "evicted.txt", b"gone from the cache"));
    ana.sync_ok(&server);
    assert!(ana.disk.contains_key(&format!("{a}.kept")));
    // The server lost both (a restored dump), and the phone's cache dropped one copy since.
    server.exec("delete from files");
    ana.disk.remove(&format!("{b}.kept"));
    ana.store.set_meta("filesAfterRestart", "1").unwrap();
    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::RestoreFiles {
            now,
            transfer: format!("r{now}"),
        },
    );
    assert_eq!(
        outcome,
        Outcome::FilesRestored {
            uploaded: 1,
            failed: 0
        }
    );
    assert_eq!(server.count("select count(*) from files"), 1);
    assert_eq!(
        ana.store.get_meta("filesAfterRestart").unwrap().as_deref(),
        Some("")
    );
    // Another phone opens what went up again.
    let mut laptop = Phone::new(&clock, "laptop");
    let signed = laptop.sign_in(&server, &email("ana"), &PW);
    assert!(matches!(signed, AccountOutcome::SignedIn { .. }));
    assert_eq!(laptop.open(&server), None);
    assert_eq!(laptop.sync(&server), None);
    let outcome = laptop.open_file(&server, TASK, &a);
    let (_, _, data) = opened(&mut laptop, outcome);
    assert!(data == kept, "the file came back changed");
    // Nothing left to do: a second round asks nothing.
    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::RestoreFiles {
            now,
            transfer: format!("r{now}"),
        },
    );
    assert_eq!(
        outcome,
        Outcome::FilesRestored {
            uploaded: 0,
            failed: 0
        }
    );
    ana.assert_no_warnings();
    laptop.assert_no_warnings();
}

const SUBTASK: &str = "00000000-0000-4000-8000-000000000002";

/// A subtask of `TASK` with a file, and `TASK`'s list made elsewhere, synced.
fn task_with_a_subtask_file(
    server: &Server,
    clock: &Clock,
    ana: &mut Phone,
    data: &[u8],
) -> String {
    let fields = json!({ "title": "Valve", "order": "a0", "parent": TASK });
    assert_eq!(ana.write(server, SUBTASK, fields), None);
    attached(ana.attach(server, SUBTASK, "valve.txt", data));
    ana.sync_ok(server);
    let account = Account::of(&email("ana"), &PW, &ana.user_id);
    let list = list_made_elsewhere(server, clock, &account);
    ana.sync_ok(server);
    list
}

#[test]
fn moving_a_task_takes_its_subtasks_and_their_files_along() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let bob = signed_up(&server, &clock, "bob", false);
    let mut ana = signed_up(&server, &clock, "ana", false);
    let fields = json!({ "title": "Gate", "order": "a0", "assignee": bob.user_id });
    assert_eq!(ana.write(&server, TASK, fields), None);
    let secret = b"the valve turns left".repeat(40);
    let list = task_with_a_subtask_file(&server, &clock, &mut ana, &secret);
    let mine = json!({ "assignee": ana.user_id });
    assert_eq!(ana.write(&server, SUBTASK, mine), None);
    // The list is shared with bob, so only `members` (which the shell says no longer holds
    // him) decides whether his assignment stays.
    server.exec(&format!(
        "insert into space_members (space_id, user_id, role) values ('{list}', '{}', 'editor')",
        bob.user_id
    ));
    ana.sync_ok(&server);

    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::MoveItem {
            now,
            item: TASK.to_owned(),
            to_list: list.clone(),
            parent: None,
            members: Some(vec![ana.user_id.clone()]),
        },
    );
    let Outcome::Moved {
        id: moved,
        moved: pairs,
    } = outcome
    else {
        panic!("not moved: {outcome:?}")
    };
    // The task first, then its subtask, each under a new id.
    let froms: Vec<&str> = pairs.iter().map(|p| p.from.as_str()).collect();
    assert_eq!(froms, [TASK, SUBTASK]);
    assert_eq!(pairs[0].to, moved);
    let sub = pairs[1].to.clone();
    assert!(sub != SUBTASK && sub != moved);
    ana.sync_ok(&server);

    let task = ana.store.get(&moved).unwrap().unwrap().payload.unwrap();
    // Not in `members`: bob's assignment is dropped; ana's own stays.
    assert!(
        task["fields"]["assignee"].is_null(),
        "{:?}",
        task["fields"]["assignee"]
    );
    let copy = ana.store.get(&sub).unwrap().unwrap().payload.unwrap();
    assert_eq!(copy["fields"]["parent"], json!(moved));
    assert_eq!(copy["fields"]["assignee"], json!(ana.user_id));
    let ids = ana.attachment_ids(&sub);
    assert_eq!(ids.len(), 1, "{ids:?}");
    let outcome = ana.open_file(&server, &sub, &ids[0]);
    let (name, _, data) = opened(&mut ana, outcome);
    assert_eq!(name, "valve.txt");
    assert!(data == secret, "the moved file differs");
    assert_eq!(
        server.count(&format!(
            "select count(*) from files where space_id = '{list}'"
        )),
        1
    );
    // The originals are gone.
    for old in [TASK, SUBTASK] {
        assert!(
            ana.store
                .get(old)
                .unwrap()
                .is_none_or(|r| r.payload.is_none())
        );
    }
    ana.assert_no_warnings();
}

#[test]
fn a_move_whose_subtask_file_cannot_be_copied_moves_nothing() {
    let Some(server) = Server::start_with(&[("ENSYDO_QUOTA_MB", "0.002")]) else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let list = task_with_a_subtask_file(&server, &clock, &mut ana, &[7; 1_200]);
    // The file fits once, not twice: its copy is refused, after the task's copy was made.
    let in_list = format!(
        "select count(*) from records where space_id = '{list}' and ciphertext is not null"
    );
    let before = server.count(&in_list);

    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::MoveItem {
            now,
            item: TASK.to_owned(),
            to_list: list.clone(),
            parent: None,
            members: None,
        },
    );
    assert_eq!(failed(&outcome), ("quota", Some(413)));
    ana.sync_ok(&server);
    // Both are where they were, and the new list holds no copy.
    for old in [TASK, SUBTASK] {
        assert!(
            ana.store
                .get(old)
                .unwrap()
                .is_some_and(|r| r.payload.is_some()),
            "{old} is gone"
        );
    }
    assert_eq!(
        ana.store.get(SUBTASK).unwrap().unwrap().payload.unwrap()["fields"]["parent"],
        json!(TASK)
    );
    assert_eq!(server.count(&in_list), before, "a copy stayed in the list");
}

#[test]
fn a_file_the_server_lost_moves_along_and_goes_up_again() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let mut ana = signed_up(&server, &clock, "ana", false);
    let list = task_with_a_subtask_file(&server, &clock, &mut ana, b"only on the phone");
    // The server answers 404 for the copy, as it does for a list one has left (8cg0xMcF).
    server.exec("delete from files");
    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::MoveItem {
            now,
            item: TASK.to_owned(),
            to_list: list.clone(),
            parent: None,
            members: None,
        },
    );
    let Outcome::Moved { moved: pairs, .. } = outcome else {
        panic!("not moved: {outcome:?}")
    };
    let sub = pairs[1].to.clone();
    let ids = ana.attachment_ids(&sub);
    assert_eq!(ids.len(), 1, "the file's entry is gone: {ids:?}");
    ana.sync_ok(&server);

    let now = clock.tick();
    let outcome = ana.files(
        &server,
        FilesEvent::RestoreFiles {
            now,
            transfer: format!("r{now}"),
        },
    );
    assert_eq!(
        outcome,
        Outcome::FilesRestored {
            uploaded: 1,
            failed: 0
        }
    );
    assert_eq!(
        server.count(&format!(
            "select count(*) from files where space_id = '{list}'"
        )),
        1
    );
    // Another phone opens it in the new list.
    let mut laptop = Phone::new(&clock, "laptop");
    let signed = laptop.sign_in(&server, &email("ana"), &PW);
    assert!(matches!(signed, AccountOutcome::SignedIn { .. }));
    assert_eq!(laptop.open(&server), None);
    assert_eq!(laptop.sync(&server), None);
    let outcome = laptop.open_file(&server, &sub, &ids[0]);
    let (_, _, data) = opened(&mut laptop, outcome);
    assert!(data == b"only on the phone", "the file came back changed");
}

/// A drawing's name and type, as the apps attach one.
const DRAWING: (&str, &str) = ("Drawing.excalidraw", "application/vnd.excalidraw+json");

impl Phone {
    /// Saves a drawing over `old`, as the Android app does after its editor closes.
    fn save_drawing(&mut self, server: &Server, old: &str, data: &[u8]) -> Outcome {
        let now = self.clock.tick();
        let source = format!("drawn-{now}");
        self.disk.insert(source.clone(), data.to_vec());
        let outcome = self.files(
            server,
            FilesEvent::Replace {
                now,
                item: TASK.to_owned(),
                id: old.to_owned(),
                transfer: format!("t{now}"),
                source: FileSource(source),
                size: data.len() as u64,
                name: FileName(DRAWING.0.to_owned()),
                kind: DRAWING.1.to_owned(),
            },
        );
        self.assert_no_temporaries();
        outcome
    }

    /// The task's drawings that aren't removed, opened: each one's `addedAt` (by which the web
    /// knows the versions of one drawing, `versionsOf`) and content, sorted by content.
    fn drawings(&mut self, server: &Server) -> Vec<(String, String)> {
        let record = self.store.get(TASK).unwrap().unwrap().payload.unwrap();
        let mut out = Vec::new();
        for id in self.attachment_ids(TASK) {
            let entry = &record["fields"]["attachments"][&id]["fields"];
            if !entry["deletedAt"].is_null() {
                continue;
            }
            let added = entry["addedAt"].as_str().unwrap().to_owned();
            let outcome = self.open_file(server, TASK, &id);
            let (name, _, data) = opened(self, outcome);
            assert_eq!(name, DRAWING.0);
            out.push((added, String::from_utf8(data).unwrap()));
        }
        out.sort_by(|a, b| a.1.cmp(&b.1));
        out
    }
}

fn replaced(outcome: Outcome) -> String {
    match outcome {
        Outcome::Replaced { id } => id,
        other => panic!("not replaced: {other:?}"),
    }
}

/// Two phones of one account that both have the task with one drawing, `"first"`: them, the
/// drawing's id and its `addedAt`.
fn two_phones_with_a_drawing(server: &Server, clock: &Clock) -> (Phone, Phone, String, String) {
    let mut ana = signed_up(server, clock, "ana", false);
    let id = attached(ana.attach(server, TASK, DRAWING.0, b"first"));
    ana.sync_ok(server);
    let mut tablet = Phone::new(clock, "tablet");
    let signed = tablet.sign_in(server, &email("ana"), &PW);
    assert!(matches!(signed, AccountOutcome::SignedIn { .. }));
    tablet.open_engine(server);
    tablet.sync_ok(server);
    let seen = tablet.drawings(server);
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].1, "first");
    let added = seen[0].0.clone();
    (ana, tablet, id, added)
}

/// Syncs until both have what the other wrote, then expects these drawings on both, all of them
/// versions of the one added at `added`.
fn assert_both_have(server: &Server, phones: [&mut Phone; 2], added: &str, contents: &[&str]) {
    let [a, b] = phones;
    for _ in 0..2 {
        a.sync_ok(server);
        b.sync_ok(server);
    }
    let expected: Vec<_> = contents
        .iter()
        .map(|c| (added.to_owned(), (*c).to_owned()))
        .collect();
    assert_eq!(a.drawings(server), expected);
    assert_eq!(b.drawings(server), expected);
    a.assert_no_warnings();
    b.assert_no_warnings();
}

#[test]
fn an_edited_drawing_reaches_the_other_phone_in_the_first_ones_place() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut ana, mut tablet, first, added) = two_phones_with_a_drawing(&server, &clock);
    let second = replaced(ana.save_drawing(&server, &first, b"first, ana"));
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &["first, ana"]);
    // And back: the tablet draws on in what it got.
    replaced(tablet.save_drawing(&server, &second, b"first, ana, tablet"));
    let both = ["first, ana, tablet"];
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &both);
}

#[test]
fn a_drawing_edited_on_two_phones_at_once_loses_neither_edit() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut ana, mut tablet, first, added) = two_phones_with_a_drawing(&server, &clock);
    // Neither has synced the other's edit: both replace the same version.
    let anas = replaced(ana.save_drawing(&server, &first, b"first, ana"));
    replaced(tablet.save_drawing(&server, &first, b"first, tablet"));
    let both = ["first, ana", "first, tablet"];
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &both);
    // Drawing on in one of them leaves the other alone.
    let more = replaced(tablet.save_drawing(&server, &anas, b"first, ana, more"));
    let both = ["first, ana, more", "first, tablet"];
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &both);
    // So does undoing that.
    let now = clock.tick();
    let undone = tablet.files(
        &server,
        FilesEvent::PutBack {
            now,
            item: TASK.to_owned(),
            id: more,
            old: anas,
        },
    );
    assert!(!matches!(undone, Outcome::Failed(_)), "{undone:?}");
    let both = ["first, ana", "first, tablet"];
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &both);
}

#[test]
fn a_drawing_saved_offline_goes_up_hours_later_beside_the_other_phones() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut ana, mut tablet, first, added) = two_phones_with_a_drawing(&server, &clock);
    // The tablet is offline: the save fails (the app keeps the file and offers it again), and
    // the drawing it was made from stays.
    tablet.offline = true;
    let outcome = tablet.save_drawing(&server, &first, b"first, tablet");
    assert_eq!(failed(&outcome), ("unreachable", None));
    let record = tablet.store.get(TASK).unwrap().unwrap().payload.unwrap();
    assert!(record["fields"]["attachments"][&first]["fields"]["deletedAt"].is_null());
    // Meanwhile the other phone replaces it, and hours later the replaced file is deleted.
    replaced(ana.save_drawing(&server, &first, b"first, ana"));
    ana.sync_ok(&server);
    clock.advance(3 * 60 * 60 * 1000);
    assert_eq!(ana.tidy(&server), Outcome::Tidied { deleted: 1 });
    // Back online, it hears of that first: the kept file goes up beside the other's.
    tablet.offline = false;
    tablet.sync_ok(&server);
    replaced(tablet.save_drawing(&server, &first, b"first, tablet"));
    let both = ["first, ana", "first, tablet"];
    assert_both_have(&server, [&mut ana, &mut tablet], &added, &both);
}
