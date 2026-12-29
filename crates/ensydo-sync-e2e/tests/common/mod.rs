//! The harness: a real `ensydo-server` on a fresh Postgres database, listening on 127.0.0.1, and
//! devices, each a [`Core`] whose storage requests a [`SqliteStore`] file answers and whose
//! server requests go out over HTTP with the device's session token, as the Android shell's do.
//!
//! The core is `!Send`, so devices live on the test's thread and block on the server's runtime
//! for each request; the server runs on that runtime's worker threads.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "test helpers: a panic fails the test"
)]
#![expect(dead_code, reason = "each test binary uses a part of the harness")]

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::io::{BufRead as _, BufReader, Write as _};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use ensydo_core::features::account::{AccountOp, Event as AccountEvent, Outcome as AccountOutcome};
use ensydo_core::features::files::FilesOp;
use ensydo_core::features::groups::{
    CallKind, Event as GroupsEvent, GroupsOp, Outcome as GroupsOutcome,
};
use ensydo_core::features::sharing::{Event as SharingEvent, Outcome as SharingOutcome, SharingOp};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::features::view_links::ViewLinksOp;
use ensydo_core::{
    Answer, Bytes, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp, TransferOp,
};
use ensydo_kernel::account::{
    AccountApi, AccountError, IncomingShare, LoginWrapKeys, ShareKind, SharesResponse,
    open_password_keys,
};
use ensydo_kernel::keys::{LOGIN_KDF, checked_login_params, derive_login_keys};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::random::Random;
use ensydo_kernel::sharing::UserInfo;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::{EngineError, RecordRef};
use ensydo_kernel::sync::shell::ShellError;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_server::auth::new_token;
use ensydo_server::config::{Env, load_config};
use ensydo_server::email_codes::{CodePurpose, create_email_code};
use ensydo_server::http::AppState;
use ensydo_server::mail::MailSender;
use ensydo_server::{db, routes};
use ensydo_types::keys::{KeyBlob, KeysResponse};
use ensydo_types::protocol::SYNC_PROTOCOL;
use http_body_util::{BodyExt, Full};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use serde_json::{Value, json};
use tokio::runtime::Runtime;
use tokio::task::JoinHandle;
use zeroize::Zeroizing;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
/// Where the clock starts (the devices share one simulated clock, [`Clock`]).
pub const T0: i64 = 1_765_000_000_000;

#[expect(
    clippy::disallowed_methods,
    reason = "tests read where their database is"
)]
fn admin_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing (as
    // ensydo-server's tests).
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the sync e2e tests would be skipped"
    );
    url
}

thread_local! {
    /// Where [`OsRandom`] comes from instead, once a test asked for runs that replay.
    static REPLAYED: RefCell<Option<u64>> = const { RefCell::new(None) };
}

/// From here on this thread's keys, ids and nonces come from `seed` (test data only): a seeded
/// run replays, down to which of two ids is smaller.
pub fn replay_randomness(seed: u64) {
    REPLAYED.with(|r| *r.borrow_mut() = Some(seed));
}

/// The OS's randomness, for keys, seeds and the store's nonces.
pub struct OsRandom;

impl Random for OsRandom {
    #[expect(
        clippy::disallowed_methods,
        reason = "the test plays the shell, which hands the core its randomness"
    )]
    fn fill(&mut self, dest: &mut [u8]) {
        let replayed = REPLAYED.with(|r| {
            let mut r = r.borrow_mut();
            let Some(state) = r.as_mut() else {
                return false;
            };
            for b in dest.iter_mut() {
                // An LCG's top byte: spread enough for ids, never for real keys.
                *state = state
                    .wrapping_mul(6_364_136_223_846_793_005)
                    .wrapping_add(1_442_695_040_888_963_407);
                *b = (*state >> 56) as u8;
            }
            true
        });
        if !replayed {
            getrandom::fill(dest).unwrap();
        }
    }
}

pub fn random32() -> [u8; 32] {
    OsRandom.array()
}

/// Eight random characters, lower-cased, for names that mustn't clash between runs.
fn short_token() -> String {
    new_token()
        .chars()
        .take(8)
        .collect::<String>()
        .to_lowercase()
}

/// One simulated clock for every device of a test: each read moves it on a millisecond, so HLC
/// stamps of different calls differ, as on real devices.
#[derive(Clone, Default)]
pub struct Clock {
    time: Rc<RefCell<i64>>,
    /// How far this device's clock is off (ms).
    off: i64,
}

impl Clock {
    pub fn new() -> Self {
        Self {
            time: Rc::new(RefCell::new(T0)),
            off: 0,
        }
    }
    /// The same clock on a device whose own is off by `ms`.
    pub fn off_by(&self, ms: i64) -> Self {
        Self {
            time: self.time.clone(),
            off: ms,
        }
    }
    pub fn tick(&self) -> i64 {
        let mut t = self.time.borrow_mut();
        *t += 1;
        *t + self.off
    }
    pub fn advance(&self, ms: i64) {
        *self.time.borrow_mut() += ms;
    }
}

/// The server: its runtime, its database and the task that serves.
pub struct Server {
    pub rt: Runtime,
    admin: String,
    db_name: String,
    db_url: String,
    addr: SocketAddr,
    /// Keeps the port of `addr` this server's own while it's down ([`Self::up`]).
    port: Option<tokio::net::TcpSocket>,
    serving: Option<JoinHandle<()>>,
    state: Option<Arc<AppState>>,
    client: Client<HttpConnector, Full<std::io::Cursor<Vec<u8>>>>,
    /// Where it keeps attachments (`ENSYDO_FILES_DIR`).
    files_dir: PathBuf,
    /// Settings on top of the defaults (`ENSYDO_*`).
    extra_env: Vec<(&'static str, &'static str)>,
    /// Whether it can send mail, from the next [`Self::up`] on.
    pub mail: bool,
    /// Its mails go out over SMTP to this one ([`Self::start_with_mail`]), not into the void.
    pub mails: Option<MailCatcher>,
}

/// A mail server that keeps what it's sent: plain SMTP on 127.0.0.1.
pub struct MailCatcher {
    port: u16,
    /// Each mail as it came: whom it's for (`RCPT TO`) and the raw message.
    got: Arc<Mutex<Vec<(String, String)>>>,
}

#[expect(
    clippy::disallowed_types,
    reason = "a test's mail server, which listens on a socket"
)]
impl MailCatcher {
    fn start() -> Self {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let got = Arc::new(Mutex::new(Vec::new()));
        let mails = Arc::clone(&got);
        // Ends with the test's process.
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mails = Arc::clone(&mails);
                std::thread::spawn(move || {
                    // A client that hangs up has nothing more to say.
                    let _ = Self::take(&stream.unwrap(), &mails);
                });
            }
        });
        Self { port, got }
    }

    fn take(
        stream: &std::net::TcpStream,
        mails: &Mutex<Vec<(String, String)>>,
    ) -> std::io::Result<()> {
        let mut out = stream;
        let mut lines = BufReader::new(stream).lines();
        let mut to = String::new();
        out.write_all(b"220 localhost ready\r\n")?;
        while let Some(line) = lines.next().transpose()? {
            let command = line.to_ascii_uppercase();
            if let Some(rest) = command.strip_prefix("RCPT TO:") {
                to = rest.trim().trim_matches(['<', '>']).to_lowercase();
            }
            if command == "DATA" {
                out.write_all(b"354 go on\r\n")?;
                let mut mail = String::new();
                while let Some(line) = lines.next().transpose()? {
                    if line == "." {
                        break;
                    }
                    mail.push_str(line.strip_prefix('.').unwrap_or(&line));
                    mail.push('\n');
                }
                mails
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .push((to.clone(), mail));
            }
            if command == "QUIT" {
                return out.write_all(b"221 bye\r\n");
            }
            out.write_all(b"250 ok\r\n")?;
        }
        Ok(())
    }

    /// The text of the mails `to` got so far, oldest first.
    pub fn to(&self, to: &str) -> Vec<String> {
        let got = self.got.lock().unwrap();
        got.iter()
            .filter(|(whom, _)| whom == to)
            .map(|(_, mail)| Self::text(mail))
            .collect()
    }

    /// The text of `to`'s mail number `n` (from 1): the server sends some after it answered.
    pub fn wait(&self, to: &str, n: usize) -> String {
        for _ in 0..200 {
            if let Some(mail) = self.to(to).get(n - 1) {
                return mail.clone();
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        panic!("no mail number {n} for {to}");
    }

    /// The plain-text part of a message, its quoted-printable undone.
    pub fn text(mail: &str) -> String {
        let part = mail.split("Content-Type: text/plain").nth(1).unwrap();
        let (head, body) = part.split_once("\n\n").unwrap();
        let until_boundary = |body: &str| body.split("\n--").next().unwrap().to_owned();
        if !head.contains("quoted-printable") {
            return until_boundary(body);
        }
        // Its wrapped lines joined first: a link's token may go on with `--` on the next one.
        let body = until_boundary(&body.replace("=\n", ""));
        let mut parts = body.split('=');
        let mut out = parts.next().unwrap().as_bytes().to_vec();
        for part in parts {
            let (hex, rest) = part.split_at_checked(2).unwrap();
            out.push(u8::from_str_radix(hex, 16).unwrap());
            out.extend_from_slice(rest.as_bytes());
        }
        String::from_utf8(out).unwrap()
    }
}

impl Server {
    /// A server on a fresh database, or `None` without `TEST_DATABASE_URL`.
    pub fn start() -> Option<Self> {
        Self::start_with(&[])
    }

    /// A server where sharing finds people by email (`ENSYDO_USER_DISCOVERY=on`); by default
    /// (emails proven by code) it doesn't: only people already in a list with the asker.
    pub fn start_discoverable() -> Option<Self> {
        Self::start_with(&[("ENSYDO_USER_DISCOVERY", "on")])
    }

    /// A server whose mails really go out, to a mail server of the test's ([`Self::mails`]).
    pub fn start_with_mail() -> Option<Self> {
        let mut server = Self::start()?;
        server.down();
        server.mails = Some(MailCatcher::start());
        server.up();
        Some(server)
    }

    /// What `to`'s mail number `n` (from 1) says.
    pub fn mail_to(&self, to: &str, n: usize) -> String {
        self.mails.as_ref().expect("no mails kept").wait(to, n)
    }

    /// A server on a fresh database with more settings than the defaults.
    pub fn start_with(extra_env: &[(&'static str, &'static str)]) -> Option<Self> {
        let admin = admin_url()?;
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let db_name = format!(
            "ensydo_e2e_{}",
            new_token().to_lowercase().replace(['-', '_'], "")
        );
        let db_url = match admin.rsplit_once('/') {
            Some((base, _)) => format!("{base}/{db_name}"),
            None => panic!("TEST_DATABASE_URL has no database"),
        };
        rt.block_on(async {
            admin_exec(&admin, &format!("create database {db_name}")).await;
            let pool = db::connect(&db_url).unwrap();
            db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
        });
        let mut connector = HttpConnector::new();
        connector.set_nodelay(true);
        // No pooled connections: a restarted server must not be reached through an old one.
        let client = {
            let _guard = rt.enter();
            Client::builder(TokioExecutor::new())
                .pool_max_idle_per_host(0)
                .build(connector)
        };
        let files_dir = store_dir("files");
        let mut server = Self {
            rt,
            files_dir,
            admin,
            db_name,
            db_url,
            addr: SocketAddr::from(([127, 0, 0, 1], 0)),
            port: None,
            serving: None,
            state: None,
            client,
            extra_env: extra_env.to_vec(),
            mail: true,
            mails: None,
        };
        server.up();
        Some(server)
    }

    /// Starts serving: a new app state (pool, caches) on the same database and address.
    pub fn up(&mut self) {
        assert!(self.serving.is_none(), "the server is up already");
        let files_dir = self.files_dir.to_str().unwrap().to_owned();
        let smtp_port = self.mails.as_ref().map_or(25, |m| m.port).to_string();
        let env: Env = [
            ("ENSYDO_SMTP_PORT", smtp_port.as_str()),
            ("ENSYDO_FILES_DIR", files_dir.as_str()),
            ("DATABASE_URL", self.db_url.as_str()),
            ("ENSYDO_APP_URL", "http://app.test"),
            ("ENSYDO_DATA_KEY", DATA_KEY),
            ("ENSYDO_SMTP_HOST", "localhost"),
            ("ENSYDO_SMTP_SECURITY", "off"),
            ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
            ("ENSYDO_EMAILS_VERIFIED", "false"),
        ]
        .iter()
        .chain(self.extra_env.iter())
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
        let (state, app) = {
            let _guard = self.rt.enter();
            // As small as it goes: a request that asks for a second connection hangs.
            let pool = db::connect(&format!("{}?max=1", self.db_url)).unwrap();
            let mut state = AppState::new(config, pool, "test".into(), 7).unwrap();
            let sender = match self.mails {
                Some(_) => MailSender::smtp(state.config.mail.as_ref().unwrap()).unwrap(),
                None => MailSender::capture().unwrap().0,
            };
            state.mail = self.mail.then_some(sender);
            let state = Arc::new(state);
            let app = routes::api(Arc::clone(&state)).unwrap().into_router();
            (state, app)
        };
        // A second socket on the port, which never listens: a stopped server refuses connections,
        // and nothing else on the machine is given its port before it's back (the tests run side
        // by side: another one's server or connection took it, "Address already in use").
        if self.port.is_none() {
            let port = tokio::net::TcpSocket::new_v4().unwrap();
            port.set_reuseaddr(true).unwrap();
            port.bind(self.addr).unwrap();
            self.addr = port.local_addr().unwrap();
            self.port = Some(port);
        }
        let listener = self
            .rt
            .block_on(tokio::net::TcpListener::bind(self.addr))
            .unwrap();
        self.serving = Some(self.rt.spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        }));
        self.state = Some(state);
    }

    /// Stops serving (a crash: no draining); requests fail until [`Server::up`].
    pub fn down(&mut self) {
        if let Some(task) = self.serving.take() {
            task.abort();
            let _ = self.rt.block_on(task);
        }
        self.state = None;
    }

    /// The address it serves at, the same after every [`Self::up`].
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// Whether it serves.
    pub fn is_up(&self) -> bool {
        self.serving.is_some()
    }

    /// A crash and a start on the same database.
    pub fn restart(&mut self) {
        self.down();
        self.up();
    }

    /// A restart on the same database with other settings than the defaults (a server whose
    /// user discovery was turned on or off).
    pub fn restart_with(&mut self, extra_env: &[(&'static str, &'static str)]) {
        self.down();
        self.extra_env = extra_env.to_vec();
        self.up();
    }

    /// Sends a request; `Err` when nothing came back.
    pub fn send(
        &self,
        method: &str,
        path: &str,
        headers: &[(String, String)],
        body: Vec<u8>,
    ) -> Result<(u16, Vec<u8>), String> {
        self.rt
            .block_on(self.send_async(method, path, headers, body))
    }

    pub async fn send_async(
        &self,
        method: &str,
        path: &str,
        headers: &[(String, String)],
        body: Vec<u8>,
    ) -> Result<(u16, Vec<u8>), String> {
        let mut req = http::Request::builder()
            .method(method)
            .uri(format!("http://{}{path}", self.addr))
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1");
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let req = req.body(Full::new(std::io::Cursor::new(body))).unwrap();
        let res = self.client.request(req).await.map_err(|e| e.to_string())?;
        let status = res.status().as_u16();
        let body = res
            .into_body()
            .collect()
            .await
            .map_err(|e| e.to_string())?
            .to_bytes()
            .to_vec();
        Ok((status, body))
    }

    /// A JSON call; panics when nothing came back.
    pub fn json(&self, method: &str, path: &str, token: Option<&str>, body: Value) -> (u16, Value) {
        self.rt.block_on(self.json_async(method, path, token, body))
    }

    pub async fn json_async(
        &self,
        method: &str,
        path: &str,
        token: Option<&str>,
        body: Value,
    ) -> (u16, Value) {
        let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
        if let Some(token) = token {
            headers.push(("authorization".into(), format!("Bearer {token}")));
        }
        let body = if body.is_null() {
            Vec::new()
        } else {
            serde_json::to_vec(&body).unwrap()
        };
        let (status, body) = self.send_async(method, path, &headers, body).await.unwrap();
        let value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        (status, value)
    }

    /// Where it keeps attachments.
    pub fn files_dir(&self) -> &std::path::Path {
        &self.files_dir
    }

    /// Runs `sql` on the test's database and returns the first column of each row as i64.
    pub fn count(&self, sql: &str) -> i64 {
        let url = self.db_url.clone();
        let sql = sql.to_owned();
        self.rt.block_on(async move {
            let (client, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .unwrap();
            tokio::spawn(conn);
            let row = client.query_one(&sql, &[]).await.unwrap();
            row.get::<_, i64>(0)
        })
    }

    /// Runs `sql` on the test's database and returns the first column of its first row as text.
    pub fn text(&self, sql: &str) -> String {
        let url = self.db_url.clone();
        let sql = sql.to_owned();
        self.rt.block_on(async move {
            let (client, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .unwrap();
            tokio::spawn(conn);
            let row = client.query_one(&sql, &[]).await.unwrap();
            row.get::<_, String>(0)
        })
    }

    /// Runs `sql` (statements, no answer) on the test's database.
    pub fn exec(&self, sql: &str) {
        let url = self.db_url.clone();
        let sql = sql.to_owned();
        self.rt.block_on(async move {
            let (client, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
                .await
                .unwrap();
            tokio::spawn(conn);
            client.batch_execute(&sql).await.unwrap();
        });
    }

    /// The code the server mails to `email` for a sign-up, made the way the server makes it.
    pub fn signup_code(&self, email: &str) -> String {
        let state = Arc::clone(self.state.as_ref().expect("the server is down"));
        let email = email.to_owned();
        self.rt.block_on(async move {
            let db = state.pool.get().await.unwrap();
            create_email_code(&**db, &state.data_key, CodePurpose::Signup, &email, None)
                .await
                .unwrap()
        })
    }

    /// The code the server mails to confirm the address of the account `user_id`, made the way the
    /// server makes it.
    pub fn confirm_code(&self, email: &str, user_id: &str) -> String {
        self.email_code(CodePurpose::Confirm, email, user_id)
    }

    /// The code the server mails to `email`, the new address of the account `user_id`.
    pub fn change_code(&self, email: &str, user_id: &str) -> String {
        self.email_code(CodePurpose::Change, email, user_id)
    }

    fn email_code(&self, purpose: CodePurpose, email: &str, user_id: &str) -> String {
        let state = Arc::clone(self.state.as_ref().expect("the server is down"));
        let email = email.to_owned();
        let user = uuid::Uuid::parse_str(user_id).unwrap();
        self.rt.block_on(async move {
            let db = state.pool.get().await.unwrap();
            create_email_code(&**db, &state.data_key, purpose, &email, Some(user))
                .await
                .unwrap()
        })
    }

    /// A reset link's token for `email`, made the way `/auth/password/forgot` makes it (whose
    /// mail a test can't read).
    pub fn reset_token(&self, email: &str) -> String {
        let state = Arc::clone(self.state.as_ref().expect("the server is down"));
        let email = email.to_owned();
        self.rt.block_on(async move {
            let db = state.pool.get().await.unwrap();
            ensydo_server::logins::create_password_reset(&**db, &state.data_key, &email)
                .await
                .unwrap()
                .expect("no account with that address")
        })
    }

    /// Signs `name` up through the API (the mailed code made the way the server makes it), with
    /// login keys derived as a client derives them.
    pub fn sign_up(&self, name: &str) -> Account {
        let email = format!("{name}-{}@example.test", short_token()).to_lowercase();
        // Random, as a person picks one: nothing a test writes down.
        let password = new_token();
        let code = self.signup_code(&email);
        let keys = derive_login_keys(&email, &password, &LOGIN_KDF).unwrap();
        let (status, answer) = self.json(
            "POST",
            "/api/auth/password/signup",
            None,
            json!({ "email": email, "password": keys.auth_key, "code": code, "app": true,
                    "kdf": LOGIN_KDF }),
        );
        assert_eq!(status, 200, "signup: {answer}");
        let token = answer["token"].as_str().unwrap().to_owned();
        let (status, me) = self.json("GET", "/api/me", Some(&token), Value::Null);
        assert_eq!(status, 200, "me: {me}");
        Account {
            email,
            password,
            user_id: me["id"].as_str().unwrap().to_owned(),
            first_token: RefCell::new(Some(token)),
        }
    }

    /// Logs `account` in as a client does: its login parameters, the keys derived from them, the
    /// token, and the master key opened from the key blob (or the blob set up on first use).
    pub fn log_in(&self, account: &Account) -> (String, Zeroizing<[u8; 32]>) {
        let (status, params) = self.json(
            "POST",
            "/api/auth/password/params",
            None,
            json!({ "email": account.email }),
        );
        assert_eq!(status, 200, "params: {params}");
        let params = checked_login_params(&params).expect("login params");
        let keys = derive_login_keys(&account.email, &account.password, &params.kdf).unwrap();
        let token = match account.first_token.borrow_mut().take() {
            Some(token) => token,
            None => {
                let (status, answer) = self.json(
                    "POST",
                    "/api/auth/password/login",
                    None,
                    json!({ "email": account.email, "password": keys.auth_key, "app": true }),
                );
                assert_eq!(status, 200, "login: {answer}");
                answer["token"].as_str().unwrap().to_owned()
            }
        };
        let api = Api {
            server: self,
            token: token.clone(),
        };
        let opened = self
            .rt
            .block_on(open_password_keys(
                &mut OsRandom,
                &api,
                &LoginWrapKeys {
                    wrap_key: keys.wrap_key.as_slice(),
                    kdf: &params.kdf,
                    old_wrap_key: None,
                },
            ))
            .map_err(|e: AccountError| e.to_string())
            .unwrap();
        let mut master = Zeroizing::new([0u8; 32]);
        master.copy_from_slice(&opened.master_key);
        (token, master)
    }

    /// The account's auth key, as a client sends it in place of the password.
    pub fn auth_key(account: &Account) -> String {
        derive_login_keys(&account.email, &account.password, &LOGIN_KDF)
            .unwrap()
            .auth_key
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.down();
        remove_dir(&self.files_dir);
        let (admin, name) = (self.admin.clone(), self.db_name.clone());
        self.rt.block_on(drop_database(&admin, &name));
    }
}

/// Drops a test's database, whoever is still connected. Not `with (force)`: that also ends an
/// autovacuum worker in it, which a role that isn't a superuser may not ("permission denied to
/// terminate process"). A plain drop ends those by itself, so only our own connections are
/// closed here, and new ones refused.
async fn drop_database(admin: &str, name: &str) {
    for sql in [
        format!("alter database {name} with allow_connections false"),
        format!(
            "select pg_terminate_backend(pid) from pg_stat_activity
             where datname = '{name}' and usename = current_user"
        ),
        format!("drop database {name}"),
    ] {
        admin_exec(admin, &sql).await;
    }
}

async fn admin_exec(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

/// A signed-up person.
pub struct Account {
    pub email: String,
    pub password: String,
    pub user_id: String,
    /// The sign-up's session, taken by the first device that logs in.
    first_token: RefCell<Option<String>>,
}

impl Account {
    /// An account signed up some other way (through the core): its first login makes a session.
    pub fn of(email: &str, password: &str, user_id: &str) -> Self {
        Self {
            email: email.to_owned(),
            password: password.to_owned(),
            user_id: user_id.to_owned(),
            first_token: RefCell::new(None),
        }
    }
}

/// The account API (`AccountApi`) over HTTP: the key blob, the identity and the shares.
pub struct Api<'a> {
    pub server: &'a Server,
    pub token: String,
}

fn api_error(what: &str, status: u16, body: &Value) -> EngineError {
    EngineError::Shell(ShellError(format!("{what}: {status} {body}")))
}

impl AccountApi for Api<'_> {
    async fn get_keys(&self) -> Result<Option<KeysResponse>, EngineError> {
        let (status, body) = self
            .server
            .json_async("GET", "/api/keys", Some(&self.token), Value::Null)
            .await;
        match status {
            404 => Ok(None),
            200 => Ok(Some(serde_json::from_value(body).unwrap())),
            _ => Err(api_error("get keys", status, &body)),
        }
    }
    async fn put_keys(&self, blob: &KeyBlob, rev: u64) -> Result<Option<u64>, EngineError> {
        let (status, body) = self
            .server
            .json_async(
                "PUT",
                "/api/keys",
                Some(&self.token),
                json!({ "blob": blob, "rev": rev }),
            )
            .await;
        match status {
            409 => Ok(None),
            200 => Ok(body["rev"].as_u64()),
            _ => Err(api_error("put keys", status, &body)),
        }
    }
    async fn get_session_key(&self) -> Result<Option<String>, EngineError> {
        Ok(None)
    }
    async fn put_session_key(&self, _key: &str) -> Result<(), EngineError> {
        Ok(())
    }
    async fn put_identity(&self, public: &str, kem: &str) -> Result<(), EngineError> {
        let body = json!({ "publicKey": public, "kemPublicKey": kem, "protocol": SYNC_PROTOCOL });
        let (status, body) = self
            .server
            .json_async("PUT", "/api/identity", Some(&self.token), body)
            .await;
        match status {
            200 | 204 => Ok(()),
            _ => Err(api_error("put identity", status, &body)),
        }
    }
    async fn get_shares(&self) -> Result<SharesResponse, EngineError> {
        let (status, body) = self
            .server
            .json_async("GET", "/api/shares", Some(&self.token), Value::Null)
            .await;
        if status != 200 {
            return Err(api_error("get shares", status, &body));
        }
        let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
        let shares = body["shares"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|s| IncomingShare {
                id: text(&s["id"]),
                space_id: text(&s["spaceId"]),
                kind: match s["kind"].as_str() {
                    Some("invite") => ShareKind::Invite,
                    Some("key") => ShareKind::Key,
                    Some("profile") => ShareKind::Profile,
                    _ => ShareKind::Other,
                },
                from: UserInfo {
                    id: text(&s["from"]["id"]),
                    email: s["from"]["email"].as_str().map(str::to_owned),
                    public_key: text(&s["from"]["publicKey"]),
                    kem_public_key: s["from"]["kemPublicKey"].as_str().map(str::to_owned),
                },
                sealed: text(&s["sealed"]),
                viewer: s["role"] == "viewer",
            })
            .collect();
        Ok(SharesResponse {
            shares,
            requests: Vec::new(),
        })
    }
    async fn accept_share(&self, id: &str) -> Result<bool, EngineError> {
        let (status, body) = self
            .server
            .json_async(
                "POST",
                &format!("/api/shares/{id}/accept"),
                Some(&self.token),
                Value::Null,
            )
            .await;
        match status {
            200 | 204 => Ok(true),
            404 => Ok(false),
            _ => Err(api_error("accept share", status, &body)),
        }
    }
    async fn decline_share(&self, _id: &str) -> Result<(), EngineError> {
        Ok(())
    }
    fn warn(&self, _message: &str) {}
}

impl Drop for Device {
    fn drop(&mut self) {
        if let Some(dir) = self.path.parent() {
            remove_dir(dir);
        }
    }
}

/// Removes a directory [`store_dir`] made, and what's in it.
pub fn remove_dir(dir: &std::path::Path) {
    let _ = std::fs::remove_dir_all(dir);
}

/// What a device does to the next server request it sends (the fault the test wants).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    /// The request reaches the server, but its answer is lost (the core hears `Failed`).
    LoseAnswer,
    /// The server goes down just before the request ([`Device`]s only).
    Crash,
    /// The request never reaches the server.
    Unsent,
    /// The request reaches the server twice (a retry below the app); the second answer counts.
    Twice,
    /// The request reaches the server twice at the same moment; the first one's answer counts
    /// ([`Phone`]s only).
    TwiceAtOnce,
    /// The server answers 503 without doing anything.
    Unavailable,
}

/// A device: a core, its store's file and its session.
pub struct Device {
    pub name: String,
    pub core: Core,
    pub store: ensydo_store_sqlite::SqliteStore,
    path: PathBuf,
    key: String,
    pub token: String,
    master: Zeroizing<[u8; 32]>,
    pub user_id: String,
    pub clock: Clock,
    /// Answers every server request `Failed`, as with no network.
    pub offline: bool,
    /// Faults for upcoming server requests whose path ends with the first string.
    pub faults: Vec<(String, Fault)>,
    /// The calls that finished, with their errors.
    pub done: Vec<(Call, Option<String>)>,
    /// The warnings the engine told.
    pub warnings: Vec<String>,
    /// The server requests sent, as (path, status or 0 when none came back).
    pub sent: Vec<(String, u16)>,
}

#[expect(
    clippy::disallowed_methods,
    reason = "each device's store is a file in a directory of its own"
)]
pub fn store_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "ensydo-sync-e2e-{}-{name}-{}",
        std::process::id(),
        short_token()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

impl Device {
    /// A new device of `account`: logs in, opens a fresh store and the core's sync engine.
    pub fn sign_in(server: &mut Server, account: &Account, name: &str, clock: &Clock) -> Self {
        let (token, master) = server.log_in(account);
        let path = store_dir(name).join("store.db");
        let key = LocalKey::new_stored(&mut OsRandom).to_string();
        let store = Self::open_store(&path, &key);
        let mut d = Self {
            name: name.to_owned(),
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(random32()),
                master_key: Some(master.clone()),
            }),
            store,
            path,
            key,
            token,
            master,
            user_id: account.user_id.clone(),
            clock: clock.clone(),
            offline: false,
            faults: Vec::new(),
            done: Vec::new(),
            warnings: Vec::new(),
            sent: Vec::new(),
        };
        d.open(server);
        d
    }

    fn open_store(path: &std::path::Path, key: &str) -> ensydo_store_sqlite::SqliteStore {
        ensydo_store_sqlite::SqliteStore::open(
            path.to_str().unwrap(),
            LocalKey::from_stored(key).unwrap(),
            &Zeroizing::new(random32()),
        )
        .unwrap()
    }

    fn open(&mut self, server: &mut Server) {
        let now = self.clock.tick();
        let user_id = self.user_id.clone();
        let error = self.call(
            server,
            SyncEvent::Open {
                now,
                user_id,
                before_merge: false,
            },
        );
        assert_eq!(error, None, "{}: open", self.name);
    }

    /// The app restarted: a new core over the same store file (and session).
    pub fn restart(&mut self, server: &mut Server) {
        self.store = Self::open_store(&self.path, &self.key);
        self.core = Core::with_secrets(Secrets {
            seed: Zeroizing::new(random32()),
            master_key: Some(self.master.clone()),
        });
        self.open(server);
    }

    /// Sends `event` and answers everything it leads to until nothing is open; returns the
    /// error of the call it started.
    pub fn call(&mut self, server: &mut Server, event: SyncEvent) -> Option<String> {
        let before = self.done.len();
        let mut open: Vec<Request> = Vec::new();
        let first = self.core.update(Event::Sync(event));
        self.take(first, &mut open);
        // In the order asked: the engine's own steps queue behind each other.
        while !open.is_empty() {
            let r = open.remove(0);
            let Some(id) = r.id else {
                panic!("{}: a request without an id", self.name)
            };
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Compute(op) => ensydo_core::compute(op.clone()),
                Effect::Server(op) => self.serve(server, op),
                Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve(id, answer).unwrap();
            self.take(next, &mut open);
        }
        let finished = &self.done[before..];
        assert_eq!(finished.len(), 1, "{}: {finished:?}", self.name);
        finished[0].1.clone()
    }

    fn take(&mut self, requests: Vec<Request>, open: &mut Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => open.push(r),
                (None, Effect::Sync(SyncOp::Done { call, error })) => {
                    self.done.push((call.clone(), error.clone()));
                }
                (None, Effect::Sync(SyncOp::Warn { message })) => {
                    self.warnings.push(message.clone());
                }
                (None, _) => {}
            }
        }
    }

    fn serve(&mut self, server: &mut Server, op: ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            mut headers,
            body,
            anonymous,
            ..
        } = op
        else {
            // A pause between an upload's tries: nothing to wait for here.
            return Answer::Done;
        };
        if self.offline {
            self.sent.push((path, 0));
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        let fault = self
            .faults
            .iter()
            .position(|(p, _)| path.ends_with(p.as_str()))
            .map(|i| self.faults.remove(i).1);
        match fault {
            Some(Fault::Crash) => server.down(),
            Some(Fault::Unsent | Fault::Unavailable | Fault::Twice | Fault::TwiceAtOnce) => {
                panic!("{}: a fault only phones have", self.name)
            }
            Some(Fault::LoseAnswer) | None => {}
        }
        if !anonymous {
            headers.push(("authorization".into(), format!("Bearer {}", self.token)));
        }
        let sent = server.send(method.as_str(), &format!("/api{path}"), &headers, body);
        match (sent, fault) {
            (Ok((status, _)), Some(Fault::LoseAnswer)) => {
                self.sent.push((path, status));
                Answer::Failed {
                    message: "the connection dropped".into(),
                }
            }
            (Ok((status, body)), _) => {
                self.sent.push((path, status));
                Answer::Response { status, body }
            }
            (Err(message), _) => {
                self.sent.push((path, 0));
                Answer::Failed { message }
            }
        }
    }

    /// Writes `fields` into task `id` (a new task if there's none).
    pub fn write(&mut self, server: &mut Server, id: &str, fields: Value) -> Option<String> {
        let Value::Object(fields) = fields else {
            panic!("fields must be an object")
        };
        let now = self.clock.tick();
        let record = RecordRef {
            space_id: self.user_id.clone(),
            id: id.to_owned(),
            key_id: "master".into(),
        };
        self.call(
            server,
            SyncEvent::Write {
                now,
                record,
                fields: fields as Obj,
            },
        )
    }

    /// Adds task `id` as the apps do: a title and an order.
    pub fn add(&mut self, server: &mut Server, id: &str, title: &str) -> Option<String> {
        self.write(server, id, json!({ "title": title, "order": "a0" }))
    }

    /// One sync (push and pull); its error.
    pub fn sync(&mut self, server: &mut Server) -> Option<String> {
        let now = self.clock.tick();
        self.call(server, SyncEvent::Sync { now })
    }

    /// Syncs, panicking on an error.
    pub fn synced(&mut self, server: &mut Server) {
        if let Some(e) = self.sync(server) {
            panic!("{}: sync failed: {e}", self.name);
        }
    }

    /// Every record stored, by id.
    pub fn records(&self) -> BTreeMap<String, LocalRecord> {
        self.store
            .all()
            .unwrap()
            .into_iter()
            .map(|r| (r.id.clone(), r))
            .collect()
    }

    /// What each task holds (the payload, stamps included), by id.
    pub fn payloads(&self) -> BTreeMap<String, Value> {
        self.records()
            .into_iter()
            .filter_map(|(id, r)| r.payload.map(|p| (id, Value::Object(p))))
            .collect()
    }

    /// A field of a task, without its stamp.
    pub fn field(&self, id: &str, name: &str) -> Option<Value> {
        let r = self.store.get(id).unwrap()?;
        r.payload?.get("fields")?.get(name).cloned()
    }

    /// Records not pushed yet.
    pub fn dirty(&self) -> usize {
        self.store.dirty().unwrap().len()
    }
}

/// Task `n`'s id: a UUID, as the server takes (deterministic, so seeded runs repeat).
pub fn task(n: u64) -> String {
    format!("00000000-0000-4000-8000-{n:012x}")
}

/// Every device holds the same tasks, nothing left to push and nothing it couldn't open, and
/// none of their engines warned.
pub fn assert_converged(devices: &[&Device]) {
    let Some((first, rest)) = devices.split_first() else {
        return;
    };
    for d in devices {
        assert_eq!(d.dirty(), 0, "{}: changes left to push", d.name);
        let unopened: Vec<_> = d
            .records()
            .into_values()
            .filter(|r| r.payload.is_none() || r.pending.is_some())
            .map(|r| r.id)
            .collect();
        assert!(unopened.is_empty(), "{}: not opened: {unopened:?}", d.name);
    }
    for d in devices {
        assert!(d.warnings.is_empty(), "{} warned: {:?}", d.name, d.warnings);
    }
    let want = first.payloads();
    for d in rest {
        assert!(
            d.payloads() == want,
            "{} and {} differ:\n{:#?}\n{:#?}",
            first.name,
            d.name,
            want,
            d.payloads()
        );
    }
}

/// What still fits on a device that got full ([`Phone::room`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Room {
    None,
    Some,
}

/// A device that isn't signed in yet: a core with a seed and no master key, its store and,
/// once signed in, the session token the shell keeps.
pub struct Phone {
    pub core: Core,
    pub store: ensydo_store_sqlite::SqliteStore,
    pub path: PathBuf,
    pub key: String,
    pub token: Option<String>,
    pub user_id: String,
    pub clock: Clock,
    pub offline: bool,
    pub done: Vec<(Call, Option<String>)>,
    pub warnings: Vec<String>,
    /// The sharing flows' notifications, until [`Phone::sharing`] takes them.
    pub sharing_ops: Vec<SharingOp>,
    /// The group flows' notifications, until [`Phone::groups`] takes them.
    pub groups_ops: Vec<GroupsOp>,
    /// The view links' notifications, until the test takes them.
    pub view_link_ops: Vec<ViewLinksOp>,
    /// The files flows' notifications, until the test takes them.
    pub files_ops: Vec<FilesOp>,
    /// The waits the core asked for (`ServerOp::Wait`), answered at once.
    pub waits: Vec<u64>,
    /// The phone's files, by the opaque names the core uses ([`TransferOp`]): what the user
    /// picked, and the core's temporaries.
    pub disk: BTreeMap<String, Vec<u8>>,
    /// Reads return at most this many bytes, varying from a fixed seed (a stream's short
    /// reads); `None`: as many as asked.
    pub short_reads: Option<usize>,
    pub rng: u64,
    /// Faults for upcoming server requests, each for the first whose path contains the string.
    pub faults: Vec<(String, Fault)>,
    /// The device is full: how many of a hundred writes to its store fail (0: there's room; a
    /// small one may still fit where a larger one doesn't).
    pub full: u64,
    /// How many failed so far.
    pub unsaved: usize,
    /// This many more writes fit; then none do, or only that one doesn't (`Room::Some`: a large
    /// one, where smaller ones still fit).
    pub room: Option<(usize, Room)>,
    /// The app is killed once this many more requests of the core were answered.
    pub kill_after: Option<usize>,
    /// The same, counting only what changes something: writes to its store and what's sent to the
    /// server. (Killed after a read, it's as if killed after the write before.)
    pub kill_after_writes: Option<usize>,
    /// It was: the run ended there, and the phone needs [`Phone::reopen`].
    pub killed: bool,
    /// An event that comes in once this many requests of the next run were answered: the user
    /// taps while a sync runs.
    pub meanwhile: Option<(usize, Event)>,
    /// What another device does just before this one's next request whose path contains the string.
    pub before: Option<(String, Meanwhile)>,
    /// What a server that lies makes of its JSON answers to the paths that end with the string.
    pub lies: Option<(String, Lie)>,
}

/// How a server that lies changes an answer.
pub type Lie = Box<dyn Fn(&mut Value)>;

/// Something that happens on the server while a [`Phone`] is in the middle of a run.
pub type Meanwhile = Box<dyn FnOnce(&Server)>;

impl Drop for Phone {
    fn drop(&mut self) {
        if let Some(dir) = self.path.parent() {
            remove_dir(dir);
        }
    }
}

pub fn open_store(path: &std::path::Path, key: &str) -> ensydo_store_sqlite::SqliteStore {
    ensydo_store_sqlite::SqliteStore::open(
        path.to_str().unwrap(),
        LocalKey::from_stored(key).unwrap(),
        &Zeroizing::new(random32()),
    )
    .unwrap()
}

pub fn core_with(master_key: Option<Key>) -> Core {
    Core::with_secrets(Secrets {
        seed: Zeroizing::new(random32()),
        master_key,
    })
}

pub fn fresh_core() -> Core {
    core_with(None)
}

/// Whether carrying it out leaves the phone's store or the server other than before.
fn changes_something(effect: &Effect) -> bool {
    match effect {
        Effect::Storage(op) => matches!(
            op,
            StorageOp::PutIfUnchanged { .. }
                | StorageOp::Remove { .. }
                | StorageOp::RemoveUnchanged { .. }
                | StorageOp::SetMeta { .. }
                | StorageOp::SetMetaIf { .. }
        ),
        Effect::Server(ServerOp::Fetch { method, .. }) => method.as_str() != "GET",
        _ => false,
    }
}

impl Phone {
    pub fn new(clock: &Clock, name: &str) -> Self {
        Self::with_master_key(clock, name, None)
    }

    /// A phone whose core was made with `master_key` in its secrets (no account flow ran).
    pub fn with_master_key(clock: &Clock, name: &str, master_key: Option<Key>) -> Self {
        let path = store_dir(name).join("store.db");
        let key = LocalKey::new_stored(&mut OsRandom).to_string();
        Self {
            core: core_with(master_key),
            store: open_store(&path, &key),
            path,
            key,
            token: None,
            user_id: String::new(),
            clock: clock.clone(),
            offline: false,
            done: Vec::new(),
            warnings: Vec::new(),
            sharing_ops: Vec::new(),
            groups_ops: Vec::new(),
            view_link_ops: Vec::new(),
            files_ops: Vec::new(),
            waits: Vec::new(),
            disk: BTreeMap::new(),
            short_reads: None,
            rng: 0x2545_f491_4f6c_dd1d,
            faults: Vec::new(),
            full: 0,
            unsaved: 0,
            room: None,
            kill_after: None,
            kill_after_writes: None,
            killed: false,
            meanwhile: None,
            before: None,
            lies: None,
        }
    }

    /// The app restarted: a new core over the same store file, not signed in (no master key).
    pub fn reboot(&mut self) {
        self.store = open_store(&self.path, &self.key);
        self.core = fresh_core();
    }

    /// The app started again after it was closed or killed: a new core with the master key over
    /// the same store. Not opened yet.
    pub fn reopen(&mut self, master_key: Key) {
        self.store = open_store(&self.path, &self.key);
        self.core = core_with(Some(master_key));
        self.killed = false;
        self.kill_after = None;
        self.kill_after_writes = None;
        self.meanwhile = None;
        self.before = None;
    }

    /// A storage request, whose write fails when the device is [`Phone::full`] (as `SQLite`
    /// says it: nothing of that write is stored).
    fn keep(&mut self, op: StorageOp) -> Answer {
        let op = match self.store.answer_read(op) {
            Ok(answer) => return answer,
            Err(write) => write,
        };
        match &mut self.room {
            Some((0, left)) => {
                if *left == Room::None {
                    self.full = 100;
                }
                self.room = None;
                self.unsaved += 1;
                return Answer::Failed {
                    message: "database or disk is full".into(),
                };
            }
            Some((n, _)) => *n -= 1,
            None => {}
        }
        if self.full > 0 {
            self.rng = self.rng.wrapping_mul(0x5851_f42d_4c95_7f2d).wrapping_add(1);
            if (self.rng >> 33) % 100 < self.full {
                self.unsaved += 1;
                return Answer::Failed {
                    message: "database or disk is full".into(),
                };
            }
        }
        self.store.answer(op)
    }

    /// Sends `event`, answers what it asks until nothing is open; returns the one `Done`.
    pub fn run(&mut self, server: &Server, event: Event) -> (Vec<AccountOp>, usize) {
        let mut open: Vec<Request> = Vec::new();
        let mut account = Vec::new();
        let before = self.done.len();
        let first = self.core.update(event);
        self.take(first, &mut open, &mut account);
        let (mut answered, mut written) = (0, 0);
        loop {
            let due = self
                .meanwhile
                .as_ref()
                .is_some_and(|(at, _)| *at <= answered);
            if (due || open.is_empty())
                && let Some((_, event)) = self.meanwhile.take()
            {
                let more = self.core.update(event);
                self.take(more, &mut open, &mut account);
            }
            if open.is_empty() {
                break;
            }
            if self.kill_after.is_some_and(|n| n <= answered)
                || self.kill_after_writes.is_some_and(|n| n <= written)
            {
                self.killed = true;
                break;
            }
            answered += 1;
            let r = open.remove(0);
            written += usize::from(changes_something(&r.effect));
            let id = r.id.expect("a request without an id");
            let answer = match r.effect {
                Effect::Storage(op) => self.keep(op),
                Effect::Compute(op) => ensydo_core::compute(op.clone()),
                Effect::Server(ServerOp::Wait { ms }) => {
                    self.waits.push(ms);
                    Answer::Done
                }
                Effect::Server(op) => self.serve(server, op),
                Effect::Transfer(op) => self.transfer(server, op),
                Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve_at(id, self.clock.tick(), answer).unwrap();
            self.take(next, &mut open, &mut account);
        }
        (account, before)
    }

    pub fn take(
        &mut self,
        requests: Vec<Request>,
        open: &mut Vec<Request>,
        account: &mut Vec<AccountOp>,
    ) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => open.push(r),
                (None, Effect::Account(op)) => account.push(op.clone()),
                (None, Effect::Sync(SyncOp::Done { call, error })) => {
                    self.done.push((call.clone(), error.clone()));
                }
                (None, Effect::Sync(SyncOp::Warn { message })) => {
                    self.warnings.push(message.clone());
                }
                (None, Effect::Sharing(op)) => self.sharing_ops.push(op.clone()),
                (None, Effect::Groups(op)) => self.groups_ops.push(op.clone()),
                (None, Effect::ViewLinks(op)) => self.view_link_ops.push(op.clone()),
                (None, Effect::Files(op)) => self.files_ops.push(op.clone()),
                (None, _) => {}
            }
        }
    }

    pub fn serve(&mut self, server: &Server, op: ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            mut headers,
            body,
            anonymous,
            ..
        } = op
        else {
            return Answer::Done;
        };
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        if !anonymous
            && !headers
                .iter()
                .any(|(k, _)| k.eq_ignore_ascii_case("authorization"))
            && let Some(token) = &self.token
        {
            headers.push(("authorization".into(), format!("Bearer {token}")));
        }
        if self
            .before
            .as_ref()
            .is_some_and(|(p, _)| path.contains(p.as_str()))
            && let Some((_, other)) = self.before.take()
        {
            other(server);
        }
        let fault = self
            .faults
            .iter()
            .position(|(p, _)| path.contains(p.as_str()))
            .map(|i| self.faults.remove(i).1);
        let lost = || Answer::Failed {
            message: "the connection dropped".into(),
        };
        match fault {
            Some(Fault::Unsent) => return lost(),
            Some(Fault::Unavailable) => {
                return Answer::Response {
                    status: 503,
                    body: Vec::new(),
                };
            }
            Some(Fault::Twice) => {
                let _ = server.send(
                    method.as_str(),
                    &format!("/api{path}"),
                    &headers,
                    body.clone(),
                );
            }
            Some(Fault::LoseAnswer | Fault::Crash | Fault::TwiceAtOnce) | None => {}
        }
        let url = format!("/api{path}");
        let sent = if fault == Some(Fault::TwiceAtOnce) {
            let again = server.send_async(method.as_str(), &url, &headers, body.clone());
            let first = server.send_async(method.as_str(), &url, &headers, body);
            server.rt.block_on(async { tokio::join!(first, again).0 })
        } else {
            server.send(method.as_str(), &url, &headers, body)
        };
        match sent {
            Ok(_) if fault == Some(Fault::LoseAnswer) => lost(),
            Ok((status, mut body)) => {
                if let Some((p, lie)) = &self.lies
                    && path.ends_with(p.as_str())
                    && let Ok(mut json) = serde_json::from_slice(&body)
                {
                    lie(&mut json);
                    body = serde_json::to_vec(&json).unwrap();
                }
                Answer::Response { status, body }
            }
            Err(message) => Answer::Failed { message },
        }
    }

    /// A file transfer of the core, on the phone's disk and over HTTP to the server: what the
    /// native shell's streams do.
    pub fn transfer(&mut self, server: &Server, op: TransferOp) -> Answer {
        let auth = |token: &Option<String>| {
            token
                .iter()
                .map(|t| ("authorization".to_owned(), format!("Bearer {t}")))
                .collect::<Vec<_>>()
        };
        match op {
            TransferOp::Read { file, offset, len } => {
                let mut len = usize::try_from(len).unwrap();
                if let Some(cap) = self.short_reads {
                    self.rng = self
                        .rng
                        .wrapping_mul(6_364_136_223_846_793_005)
                        .wrapping_add(1_442_695_040_888_963_407);
                    len = len.min(1 + usize::try_from(self.rng >> 33).unwrap() % cap);
                }
                let Some(data) = self.disk.get(&file) else {
                    return Answer::Failed {
                        message: "no such file".into(),
                    };
                };
                let start = usize::try_from(offset).unwrap().min(data.len());
                let end = (start + len).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data[start..end].to_vec()),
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
            // The phone's cache of sealed copies: room for everything (a test evicts by hand).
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
            TransferOp::Upload {
                file,
                method,
                path,
                mut headers,
            } => {
                if self.offline {
                    return Answer::Failed {
                        message: "offline".into(),
                    };
                }
                // The file is read before anything goes out: a file error is the disk's.
                let Some(body) = self.disk.get(&file).cloned() else {
                    return Answer::FileFailed {
                        message: "no such file".into(),
                    };
                };
                headers.extend(auth(&self.token));
                match server.send(method.as_str(), &format!("/api{path}"), &headers, body) {
                    Ok((status, body)) => Answer::Response { status, body },
                    Err(message) => Answer::Failed { message },
                }
            }
            TransferOp::Download {
                path,
                mut headers,
                file,
            } => {
                if self.offline {
                    return Answer::Failed {
                        message: "offline".into(),
                    };
                }
                headers.extend(auth(&self.token));
                match server.send("GET", &format!("/api{path}"), &headers, Vec::new()) {
                    Ok((status, body)) if (200..300).contains(&status) => {
                        self.disk.insert(file, body);
                        Answer::Response {
                            status,
                            body: Vec::new(),
                        }
                    }
                    Ok((status, body)) => Answer::Response { status, body },
                    Err(message) => Answer::Failed { message },
                }
            }
        }
    }

    /// An account event; its outcome. A sign-in's token and user become the phone's.
    pub fn account(&mut self, server: &Server, event: AccountEvent) -> AccountOutcome {
        let want = event.call();
        let (ops, _) = self.run(server, Event::Account(event));
        let mut results = Vec::new();
        for op in ops {
            match op {
                AccountOp::Done { call, result } => results.push((call, result)),
                AccountOp::Warn { message } => self.warnings.push(message),
            }
        }
        assert_eq!(results.len(), 1, "exactly one Done: {results:?}");
        let (call, result) = results.remove(0);
        assert_eq!(call, want);
        if let AccountOutcome::SignedIn { token, user_id, .. } = &result {
            self.token = Some(token.expose().to_owned());
            self.user_id = user_id.clone();
        }
        result
    }

    pub fn now(&self) -> i64 {
        self.clock.tick()
    }

    pub fn sign_up(&mut self, server: &Server, email: &str, password: &str) -> AccountOutcome {
        let code = server.signup_code(email);
        let now = self.now();
        self.account(
            server,
            AccountEvent::SignUp {
                now,
                email: email.to_owned(),
                password: password.into(),
                locale: None,
                invite: None,
                code: Some(code),
            },
        )
    }

    pub fn sign_in(&mut self, server: &Server, email: &str, password: &str) -> AccountOutcome {
        let now = self.now();
        self.account(
            server,
            AccountEvent::SignIn {
                now,
                email: email.to_owned(),
                password: password.into(),
                device: None,
            },
        )
    }

    /// A sync event; the error of the call it started.
    pub fn sync_call(&mut self, server: &Server, event: SyncEvent) -> Option<String> {
        let before = self.done.len();
        self.run(server, Event::Sync(event));
        let finished = &self.done[before..];
        assert_eq!(finished.len(), 1, "{finished:?}");
        finished[0].1.clone()
    }

    pub fn open(&mut self, server: &Server) -> Option<String> {
        let now = self.now();
        let user_id = self.user_id.clone();
        self.sync_call(
            server,
            SyncEvent::Open {
                now,
                user_id,
                before_merge: false,
            },
        )
    }

    pub fn sync(&mut self, server: &Server) -> Option<String> {
        let now = self.now();
        self.sync_call(server, SyncEvent::Sync { now })
    }

    pub fn write(&mut self, server: &Server, id: &str, fields: Value) -> Option<String> {
        let Value::Object(fields) = fields else {
            panic!("fields must be an object")
        };
        let now = self.now();
        let record = RecordRef {
            space_id: self.user_id.clone(),
            id: id.to_owned(),
            key_id: "master".into(),
        };
        self.sync_call(
            server,
            SyncEvent::Write {
                now,
                record,
                fields: fields as Obj,
            },
        )
    }

    pub fn title(&self, id: &str) -> Option<Value> {
        let r = self.store.get(id).unwrap()?;
        r.payload?.get("fields")?.get("title").cloned()
    }

    /// A sharing event; its outcome (the one `Done`; what the flow warned goes to `warnings`).
    pub fn sharing(&mut self, server: &Server, event: &SharingEvent) -> SharingOutcome {
        self.sharing_ops.clear();
        self.run(server, Event::Sharing(event.clone()));
        let mut results = Vec::new();
        for op in std::mem::take(&mut self.sharing_ops) {
            match op {
                SharingOp::Done { call, result } => results.push((call, result)),
                SharingOp::Warn { message } => self.warnings.push(message),
            }
        }
        assert_eq!(
            results.len(),
            1,
            "exactly one Done for {event:?}: {results:?}"
        );
        results.remove(0).1
    }

    /// A groups event other than `Load`; its outcome (the one `Done` that isn't the screen's
    /// own `Load`).
    pub fn groups(&mut self, server: &Server, event: GroupsEvent) -> GroupsOutcome {
        self.groups_ops.clear();
        self.run(server, Event::Groups(event));
        let mut results: Vec<GroupsOutcome> = std::mem::take(&mut self.groups_ops)
            .into_iter()
            .filter_map(|GroupsOp::Done { call, result }| {
                (call.call != CallKind::Load).then_some(result)
            })
            .collect();
        assert_eq!(results.len(), 1, "exactly one Done: {results:?}");
        results.remove(0)
    }

    /// Two sharing events sent back to back, before any request of the first is answered; then
    /// everything is answered until nothing is open. Returns how many requests each event's own
    /// `update` asked for and the outcomes of the `Done`s in the order they came.
    pub fn sharing_pair(
        &mut self,
        server: &Server,
        first: &SharingEvent,
        second: &SharingEvent,
    ) -> ([usize; 2], Vec<SharingOutcome>) {
        self.sharing_ops.clear();
        let mut open: Vec<Request> = Vec::new();
        let mut account = Vec::new();
        let mut started = [0; 2];
        for (i, event) in [first, second].into_iter().enumerate() {
            let requests = self.core.update(Event::Sharing(event.clone()));
            started[i] = requests.iter().filter(|r| r.id.is_some()).count();
            self.take(requests, &mut open, &mut account);
        }
        while !open.is_empty() {
            let r = open.remove(0);
            let id = r.id.expect("a request without an id");
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Compute(op) => ensydo_core::compute(op.clone()),
                Effect::Server(op) => self.serve(server, op),
                Effect::Transfer(op) => self.transfer(server, op),
                Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve(id, answer).unwrap();
            self.take(next, &mut open, &mut account);
        }
        let mut results = Vec::new();
        for op in std::mem::take(&mut self.sharing_ops) {
            match op {
                SharingOp::Done { result, .. } => results.push(result),
                SharingOp::Warn { message } => self.warnings.push(message),
            }
        }
        (started, results)
    }
}
