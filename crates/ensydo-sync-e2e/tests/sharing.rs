//! What the core doesn't do yet, driven through the kernel's own flows against the real server:
//! sharing a list with another person and taking it back, and attachments up and down. Each
//! person is a kernel `SyncEngine` over a SQLite store, with an HTTP transport that has file
//! storage (written before the core's `HostTransport` had any; `tests/files.rs` drives the core).
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

mod common;

use std::path::PathBuf;

use common::{Account, Api, Clock, OsRandom, Server, random32, remove_dir, store_dir, task};
use ensydo_kernel::account::{ReceiveOptions, join_list, receive_shares, register_identity};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::members::{vouch, vouch_for_self};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::random::Random;
use ensydo_kernel::repo::attachments::{NewFile, add_attachment, read_attachment};
use ensydo_kernel::repo::items::{create_item, update_item};
use ensydo_kernel::repo::lists::create_list;
use ensydo_kernel::sharing::{UserInfo, seal_space_key};
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::StorageAdapter;
use ensydo_kernel::sync::transport::{
    Body, FileRef, FileTransport, HttpRequest, Progress, Transport, TransportError, delete_request,
    forget_request, get_request, pull_request, push_request, put_request, sent, sync_answer,
};
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use serde_json::{Value, json};
use std::cell::RefCell;
use zeroize::Zeroizing;

/// The sync and file endpoints over HTTP with a session token.
struct Net<'a> {
    server: &'a Server,
    token: String,
}

impl Net<'_> {
    async fn fetch(&self, request: HttpRequest) -> Result<(u16, Vec<u8>), TransportError> {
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
        self.server
            .send_async(
                request.method.as_str(),
                &format!("/api{}", request.path),
                &headers,
                body,
            )
            .await
            .map_err(TransportError::Network)
    }

    async fn sync<T: serde::de::DeserializeOwned>(
        &self,
        request: Result<HttpRequest, ensydo_types::wire::WireError>,
    ) -> Result<T, TransportError> {
        let request = request.map_err(|e| TransportError::Other(e.to_string()))?;
        let (status, body) = self.fetch(request).await?;
        sync_answer(status, &body)
    }
}

impl Transport for Net<'_> {
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
    ) -> Result<PullResponse, TransportError> {
        self.sync(pull_request(cursors, epoch)).await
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
    type Files = Self;
    fn files(&self) -> Option<&Self> {
        Some(self)
    }
}

impl FileTransport for Net<'_> {
    async fn put(
        &self,
        space: &str,
        id: &str,
        item: &str,
        data: &[u8],
        _progress: Option<Progress>,
    ) -> Result<(), TransportError> {
        let (status, body) = self
            .fetch(put_request(space, id, item, data.to_vec()))
            .await?;
        sent(status, &body)
    }
    async fn get(&self, space: &str, id: &str) -> Result<Vec<u8>, TransportError> {
        let (status, body) = self.fetch(get_request(space, id)).await?;
        sent(status, &body)?;
        Ok(body)
    }
    async fn delete(&self, space: &str, id: &str) -> Result<(), TransportError> {
        let (status, body) = self.fetch(delete_request(space, id)).await?;
        sent(status, &body)
    }
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        Err(TransportError::Other("not in this harness".into()))
    }
    fn has_missing(&self) -> bool {
        false
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}

/// The shell: the shared clock, the system's randomness, warnings kept for the test to check.
struct Quiet {
    clock: Clock,
    warnings: RefCell<Vec<String>>,
}

impl Shell for Quiet {
    fn wall(&self) -> i64 {
        self.clock.tick()
    }
    fn fill_random(&self, dest: &mut [u8]) {
        OsRandom.fill(dest);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, message: &str) {
        self.warnings.borrow_mut().push(message.to_owned());
    }
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        Ok(())
    }
    async fn pause_for_page(&self) {}
    async fn rejoin_moved(&self, _: Option<&[String]>) -> Result<(), String> {
        Ok(())
    }
}

type Engine<'a> = SyncEngine<SqliteStore, Net<'a>, Quiet>;

/// A person's device: logged in, its engine unlocked with the master key.
struct Person<'a> {
    user_id: String,
    engine: Engine<'a>,
    api: Api<'a>,
    dir: PathBuf,
}

impl<'a> Person<'a> {
    fn sign_in(server: &'a Server, account: &Account, name: &str, clock: &Clock) -> Self {
        let (token, master) = server.log_in(account);
        let dir = store_dir(name);
        let key = LocalKey::new_stored(&mut OsRandom);
        let store = SqliteStore::open(
            dir.join("store.db").to_str().unwrap(),
            LocalKey::from_stored(&key).unwrap(),
            &Zeroizing::new(random32()),
        )
        .unwrap();
        let net = Net {
            server,
            token: token.clone(),
        };
        let shell = Quiet {
            clock: clock.clone(),
            warnings: RefCell::new(Vec::new()),
        };
        let options = Options {
            user_id: account.user_id.clone(),
            master_key: Some(master),
            history_hold_ms: None,
            via: None,
        };
        let engine = server
            .rt
            .block_on(SyncEngine::create(store, net, shell, options))
            .unwrap();
        Self {
            user_id: account.user_id.clone(),
            engine,
            api: Api { server, token },
            dir,
        }
    }

    fn me(&self) -> UserInfo {
        UserInfo {
            id: self.user_id.clone(),
            email: None,
            public_key: self.engine.identity().unwrap().public_key,
            kem_public_key: Some(self.engine.kem_identity().unwrap().public_key),
        }
    }

    async fn sync(&self) {
        self.engine.sync().await.unwrap();
    }

    /// A field of a stored record's payload.
    async fn field(&self, id: &str, name: &str) -> Option<Value> {
        let record = StorageAdapter::get(&self.engine.storage, id)
            .await
            .unwrap()?;
        record.payload?.get("fields")?.get(name).cloned()
    }

    fn assert_no_warnings(&self) {
        let warnings = self.engine.shell.warnings.borrow();
        assert!(warnings.is_empty(), "{warnings:?}");
    }
}

impl Drop for Person<'_> {
    fn drop(&mut self) {
        remove_dir(&self.dir);
    }
}

#[expect(clippy::cast_precision_loss, reason = "times in ms are far below 2^52")]
fn ms(t: i64) -> f64 {
    t as f64
}

fn obj(value: Value) -> Obj {
    match value {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

fn list_values(name: &str) -> Obj {
    obj(json!({ "name": name, "order": "a0", "inbox": false, "forRoutine": false }))
}

/// Every file the server keeps, as bytes.
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads the server's files"
)]
fn stored_files(server: &Server) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut dirs = vec![server.files_dir().to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
            } else {
                out.push(std::fs::read(path).unwrap());
            }
        }
    }
    out
}

#[test]
fn an_attachment_goes_up_and_comes_down_on_another_device() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let ana = server.sign_up("ana");
    let phone = Person::sign_in(&server, &ana, "phone", &clock);
    let laptop = Person::sign_in(&server, &ana, "laptop", &clock);
    let secret = b"the code for the gate is 4711".repeat(3000);
    server.rt.block_on(async {
        let list = create_list(&phone.engine, &list_values("House"), None)
            .await
            .unwrap();
        let item = create_item(
            &phone.engine,
            &list,
            &obj(json!({ "title": "Gate", "order": "a0" })),
            Some(task(1)),
        )
        .await
        .unwrap();
        let file = NewFile {
            name: "gate.txt",
            kind: "text/plain",
            data: &secret,
            added_at: None,
            progress: None,
        };
        let id = add_attachment(&phone.engine, &item, file, ms(clock.tick()))
            .await
            .unwrap();
        phone.sync().await;
        laptop.sync().await;

        let attachments = laptop.field(&item, "attachments").await.unwrap();
        let entry = &attachments[&id]["fields"];
        assert_eq!(entry["name"], "gate.txt");
        assert_eq!(entry["size"], secret.len());
        let key = entry["key"].as_str().unwrap();
        let down = read_attachment(&laptop.engine, &list, &id, key)
            .await
            .unwrap();
        assert!(down == secret, "the file came down changed");
    });
    // The server keeps the file, and never its content.
    let files = stored_files(&server);
    assert_eq!(files.len(), 1);
    assert!(
        !files[0].windows(b"gate is".len()).any(|w| w == b"gate is"),
        "the server stored the file's plaintext"
    );
    phone.assert_no_warnings();
    laptop.assert_no_warnings();
}

#[test]
fn sharing_a_list_with_someone_and_taking_it_back() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (ana_account, bob_account) = (server.sign_up("ana"), server.sign_up("bob"));
    let ana = Person::sign_in(&server, &ana_account, "ana", &clock);
    let bob = Person::sign_in(&server, &bob_account, "bob", &clock);
    let photo = b"a photo of the shelf".repeat(500);
    let list = server.rt.block_on(async {
        // Both apps register their keys before any invitation (the server shows a share only to
        // keys older than it).
        register_identity(&ana.api, &ana.engine).await.unwrap();
        register_identity(&bob.api, &bob.engine).await.unwrap();

        let list = create_list(&ana.engine, &list_values("Groceries"), None)
            .await
            .unwrap();
        let milk = create_item(
            &ana.engine,
            &list,
            &obj(json!({ "title": "Milk", "order": "a0" })),
            Some(task(1)),
        )
        .await
        .unwrap();
        let file = NewFile {
            name: "shelf.jpg",
            kind: "image/jpeg",
            data: &photo,
            added_at: None,
            progress: None,
        };
        let photo_id = add_attachment(&ana.engine, &milk, file, ms(clock.tick()))
            .await
            .unwrap();
        ana.sync().await;

        // Ana invites Bob: the list's key sealed to his keys, and both vouched for.
        let bob_info = bob.me();
        let sealed = seal_space_key(
            &ana.engine,
            &list,
            &bob_info,
            &obj(json!({ "name": "Groceries" })),
        )
        .await
        .unwrap();
        let (status, body) = server
            .json_async(
                "POST",
                &format!("/api/spaces/{list}/shares"),
                Some(&ana.api.token),
                json!({ "to": bob.user_id, "kind": "invite", "sealed": sealed }),
            )
            .await;
        assert!((200..300).contains(&status), "share: {status} {body}");
        vouch_for_self(&ana.engine, &list).await.unwrap();
        vouch(
            &ana.engine,
            &list,
            &bob.user_id,
            &bob_info.public_key,
            false,
        )
        .await
        .unwrap();
        ana.sync().await;

        // Bob sees the invitation, joins, and gets the list with its task and photo.
        let received = receive_shares(
            &bob.api,
            &bob.engine,
            ReceiveOptions {
                profiles: false,
                join_from: None,
                now: clock.tick(),
            },
        )
        .await
        .unwrap();
        assert_eq!(received.invitations.len(), 1, "{received:?}");
        assert_eq!(received.invitations[0].name.as_deref(), Some("Groceries"));
        join_list(&bob.api, &bob.engine, &received.invitations[0].share, true)
            .await
            .unwrap();
        bob.sync().await;
        assert_eq!(bob.field(&milk, "title").await, Some(json!("Milk")));
        assert_eq!(bob.field(&list, "name").await, Some(json!("Groceries")));
        let attachments = bob.field(&milk, "attachments").await.unwrap();
        let key = attachments[&photo_id]["fields"]["key"].as_str().unwrap();
        let down = read_attachment(&bob.engine, &list, &photo_id, key)
            .await
            .unwrap();
        assert!(down == photo, "the photo came down changed");

        // Bob's edit reaches Ana.
        update_item(&bob.engine, &milk, obj(json!({ "title": "Oat milk" })))
            .await
            .unwrap();
        bob.sync().await;
        ana.sync().await;
        assert_eq!(ana.field(&milk, "title").await, Some(json!("Oat milk")));

        // Ana takes the list back: Bob is no member any more, and what he writes after that
        // never reaches her.
        let (status, body) = server
            .json_async(
                "DELETE",
                &format!("/api/spaces/{list}/members/{}", bob.user_id),
                Some(&ana.api.token),
                Value::Null,
            )
            .await;
        assert!((200..300).contains(&status), "unshare: {status} {body}");
        let _ = update_item(&bob.engine, &milk, obj(json!({ "title": "Cola" }))).await;
        let after = bob.engine.sync().await;
        assert!(after.is_ok(), "{after:?}");
        // His device lets the list go, and the edit he made after with it.
        assert_eq!(bob.field(&milk, "title").await, None);
        assert_eq!(bob.field(&list, "name").await, None);
        let warnings = bob.engine.shell.warnings.borrow().clone();
        assert!(
            warnings
                .iter()
                .all(|w| w.starts_with("dropping unsynced changes")),
            "{warnings:?}"
        );
        ana.sync().await;
        assert_eq!(
            ana.field(&milk, "title").await,
            Some(json!("Oat milk")),
            "bob's sync after the unshare: {after:?}"
        );
        let (status, _) = server
            .send_async(
                "GET",
                &format!("/api/spaces/{list}/files/{photo_id}"),
                &[(
                    "authorization".to_owned(),
                    format!("Bearer {}", bob.api.token),
                )],
                Vec::new(),
            )
            .await
            .unwrap();
        assert_ne!(status, 200, "bob still downloads the list's files");
        list
    });
    let members = server.count(&format!(
        "select count(*) from space_members where user_id = '{}' and space_id = '{list}'",
        bob.user_id
    ));
    assert_eq!(members, 0);
    ana.assert_no_warnings();
}
