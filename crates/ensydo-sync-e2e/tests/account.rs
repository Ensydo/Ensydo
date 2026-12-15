//! The account flows of the core (sign-up, sign-in, unlock, sign-out, …) against the real server.
//! Needs `TEST_DATABASE_URL`; without it every test passes doing nothing.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::path::PathBuf;
use std::sync::LazyLock;

use common::{Clock, OsRandom, Server, random32, remove_dir, store_dir};
use ensydo_core::features::account::{
    AccountOp, Call as AccountCall, Event as AccountEvent, Handover, Outcome, Sensitive,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, SyncOp};
use ensydo_kernel::keys::unwrap_recovery_slot;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_server::auth::new_token;
use ensydo_types::keys::KeyBlob;
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// A device that isn't signed in yet: a core with a seed and no master key, its store and,
/// once signed in, the session token the shell keeps.
struct Phone {
    core: Core,
    store: ensydo_store_sqlite::SqliteStore,
    path: PathBuf,
    key: String,
    token: Option<String>,
    user_id: String,
    clock: Clock,
    offline: bool,
    done: Vec<(Call, Option<String>)>,
    warnings: Vec<String>,
}

impl Drop for Phone {
    fn drop(&mut self) {
        if let Some(dir) = self.path.parent() {
            remove_dir(dir);
        }
    }
}

fn open_store(path: &std::path::Path, key: &str) -> ensydo_store_sqlite::SqliteStore {
    ensydo_store_sqlite::SqliteStore::open(
        path.to_str().unwrap(),
        LocalKey::from_stored(key).unwrap(),
        &Zeroizing::new(random32()),
    )
    .unwrap()
}

fn core_with(master_key: Option<Key>) -> Core {
    Core::with_secrets(Secrets {
        seed: Zeroizing::new(random32()),
        master_key,
    })
}

fn fresh_core() -> Core {
    core_with(None)
}

impl Phone {
    fn new(clock: &Clock, name: &str) -> Self {
        Self::with_master_key(clock, name, None)
    }

    /// A phone whose core was made with `master_key` in its secrets (no account flow ran).
    fn with_master_key(clock: &Clock, name: &str, master_key: Option<Key>) -> Self {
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
        }
    }

    /// The app restarted: a new core over the same store file, not signed in (no master key).
    fn reboot(&mut self) {
        self.store = open_store(&self.path, &self.key);
        self.core = fresh_core();
    }

    /// Sends `event`, answers what it asks until nothing is open; returns the one `Done`.
    fn run(&mut self, server: &Server, event: Event) -> (Vec<AccountOp>, usize) {
        let mut open: Vec<Request> = Vec::new();
        let mut account = Vec::new();
        let before = self.done.len();
        let first = self.core.update(event);
        self.take(first, &mut open, &mut account);
        while !open.is_empty() {
            let r = open.remove(0);
            let id = r.id.expect("a request without an id");
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Server(op) => self.serve(server, op),
                Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
                other => panic!("not a request: {other:?}"),
            };
            let next = self.core.resolve(id, answer).unwrap();
            self.take(next, &mut open, &mut account);
        }
        (account, before)
    }

    fn take(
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
                (None, _) => {}
            }
        }
    }

    fn serve(&self, server: &Server, op: ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            mut headers,
            body,
        } = op;
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        if !headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("authorization"))
            && let Some(token) = &self.token
        {
            headers.push(("authorization".into(), format!("Bearer {token}")));
        }
        match server.send(method.as_str(), &format!("/api{path}"), &headers, body) {
            Ok((status, body)) => Answer::Response { status, body },
            Err(message) => Answer::Failed { message },
        }
    }

    /// An account event; its outcome. A sign-in's token and user become the phone's.
    fn account(&mut self, server: &Server, event: AccountEvent) -> Outcome {
        let want = match &event {
            AccountEvent::SignUp { .. } => AccountCall::SignUp,
            AccountEvent::SignIn { .. } => AccountCall::SignIn,
            AccountEvent::TwoStep { .. } => AccountCall::TwoStep,
            AccountEvent::Unlock { .. } => AccountCall::Unlock,
            AccountEvent::SignOut { .. } => AccountCall::SignOut,
            AccountEvent::ChangePassword { .. } => AccountCall::ChangePassword,
            AccountEvent::Sessions { .. } => AccountCall::Sessions,
            AccountEvent::RevokeSession { id, .. } => AccountCall::RevokeSession { id: id.clone() },
            AccountEvent::RevokeOtherSessions { .. } => AccountCall::RevokeOtherSessions,
            AccountEvent::DeleteAccount { .. } => AccountCall::DeleteAccount,
        };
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
        if let Outcome::SignedIn { token, user_id, .. } = &result {
            self.token = Some(token.expose().to_owned());
            self.user_id = user_id.clone();
        }
        result
    }

    fn now(&self) -> i64 {
        self.clock.tick()
    }

    fn sign_up(&mut self, server: &Server, email: &str, password: &str) -> Outcome {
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

    fn sign_in(&mut self, server: &Server, email: &str, password: &str) -> Outcome {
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
    fn sync_call(&mut self, server: &Server, event: SyncEvent) -> Option<String> {
        let before = self.done.len();
        self.run(server, Event::Sync(event));
        let finished = &self.done[before..];
        assert_eq!(finished.len(), 1, "{finished:?}");
        finished[0].1.clone()
    }

    fn open(&mut self, server: &Server) -> Option<String> {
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

    fn sync(&mut self, server: &Server) -> Option<String> {
        let now = self.now();
        self.sync_call(server, SyncEvent::Sync { now })
    }

    fn write(&mut self, server: &Server, id: &str, fields: Value) -> Option<String> {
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

    fn title(&self, id: &str) -> Option<Value> {
        let r = self.store.get(id).unwrap()?;
        r.payload?.get("fields")?.get("title").cloned()
    }
}

fn signed_in(outcome: &Outcome) -> (&str, Option<&str>) {
    match outcome {
        Outcome::SignedIn {
            user_id,
            recovery_key,
            ..
        } => (user_id, recovery_key.as_ref().map(Sensitive::expose)),
        _ => panic!("not signed in"),
    }
}

fn failed(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(f) => &f.code,
        _ => panic!("not failed"),
    }
}

const TASK: &str = "00000000-0000-4000-8000-000000000001";
/// Test passwords: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));
static NEW_PW: LazyLock<String> = LazyLock::new(|| format!("new-{}", new_token()));
static WRONG_PW: LazyLock<String> = LazyLock::new(|| format!("wrong-{}", new_token()));

fn email(name: &str) -> String {
    format!("{name}@example.test")
}

/// A phone that signed up, opened and wrote a task (synced when `push`).
fn signed_up(server: &Server, clock: &Clock, name: &str, push: bool) -> (Phone, String) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email, &PW);
    assert!(signed_in(&out).1.is_some(), "no recovery key");
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    if push {
        assert_eq!(phone.sync(server), None);
    }
    (phone, email)
}

#[test]
fn sign_up_opens_and_syncs() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let email = email("ana");
    let mut phone = Phone::new(&clock, "phone");
    let out = phone.sign_up(&server, &email, &PW);
    let (user_id, recovery) = signed_in(&out);
    assert!(recovery.is_some_and(|k| !k.is_empty()));
    let (status, me) = server.json("GET", "/api/me", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200);
    assert_eq!(me["id"], user_id);
    assert_eq!(phone.open(&server), None);
    assert_eq!(
        phone.write(&server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(&server), None);
    assert_eq!(phone.store.dirty().unwrap().len(), 0);
    assert!(phone.warnings.is_empty(), "{:?}", phone.warnings);
}

#[test]
fn second_phone_signs_in_and_gets_the_task() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email) = signed_up(&server, &clock, "one", true);
    let mut second = Phone::new(&clock, "two");
    let wrong = second.sign_in(&server, &email, &WRONG_PW);
    assert_eq!(failed(&wrong), "invalid_credentials");
    let out = second.sign_in(&server, &email, &PW);
    let (user_id, recovery) = signed_in(&out);
    assert_eq!(recovery, None);
    assert_eq!(user_id, first.user_id);
    assert_eq!(second.open(&server), None);
    assert_eq!(second.sync(&server), None);
    assert_eq!(second.title(TASK), Some(json!("x")));
    assert!(
        second
            .store
            .all()
            .unwrap()
            .iter()
            .all(|r| r.payload.is_some())
    );
}

#[test]
fn unlock_uses_the_device_copy_offline() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", true);
    phone.reboot();
    phone.offline = true;
    let now = phone.now();
    let user_id = phone.user_id.clone();
    let out = phone.account(&server, AccountEvent::Unlock { now, user_id });
    assert_eq!(out, Outcome::Unlocked { unlocked: true });
    assert_eq!(phone.open(&server), None);
    assert_eq!(phone.title(TASK), Some(json!("x")));

    // A store that never signed in stays locked (and fails closed offline).
    let mut blank = Phone::new(&clock, "blank");
    blank.offline = true;
    let now = blank.now();
    let out = blank.account(
        &server,
        AccountEvent::Unlock {
            now,
            user_id: phone.user_id.clone(),
        },
    );
    assert_eq!(out, Outcome::Unlocked { unlocked: false });
}

#[test]
fn change_password() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(out, Outcome::PasswordChanged);
    let mut other = Phone::new(&clock, "two");
    assert_eq!(
        failed(&other.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
    let out = other.sign_in(&server, &email, &NEW_PW);
    signed_in(&out);
    assert_eq!(other.open(&server), None);
    assert_eq!(other.sync(&server), None);
    assert_eq!(other.title(TASK), Some(json!("x")));
}

#[test]
fn sessions_and_revoking_the_others() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let mut other = Phone::new(&clock, "two");
    signed_in(&other.sign_in(&server, &email, &PW));
    let now = phone.now();
    let Outcome::Sessions { sessions } = phone.account(&server, AccountEvent::Sessions { now })
    else {
        panic!("not sessions")
    };
    assert!(sessions.len() >= 2);
    assert_eq!(sessions.iter().filter(|s| s.current).count(), 1);
    let now = phone.now();
    let Outcome::Revoked { ended } =
        phone.account(&server, AccountEvent::RevokeOtherSessions { now })
    else {
        panic!("not revoked")
    };
    assert!(ended >= 1);
    let now = phone.now();
    let Outcome::Sessions { sessions } = phone.account(&server, AccountEvent::Sessions { now })
    else {
        panic!("not sessions")
    };
    assert_eq!(sessions.len(), 1);
    assert!(sessions[0].current);
}

#[test]
fn sign_out_refuses_unsynced_changes() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", false);
    // Sign-out syncs first (the web's `end`); offline, the task stays unsynced.
    phone.offline = true;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(failed(&out), "unsynced");
    phone.offline = false;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: false });
    assert_eq!(out, Outcome::SignedOut);
    // The engine stopped: nothing reaches it any more.
    assert!(phone.sync(&server).is_some());
    assert_eq!(phone.store.get_meta("sealedMasterKey").unwrap(), None);
    phone.reboot();
    phone.offline = true;
    let now = phone.now();
    let user_id = phone.user_id.clone();
    let out = phone.account(&server, AccountEvent::Unlock { now, user_id });
    assert_eq!(out, Outcome::Unlocked { unlocked: false });
}

fn decode_base32(text: &str) -> Vec<u8> {
    let (mut bits, mut value, mut out) = (0u32, 0u32, Vec::new());
    for c in text.bytes() {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'2'..=b'7' => c - b'2' + 26,
            _ => continue,
        };
        value = (value << 5) | u32::from(digit);
        bits += 5;
        if bits >= 8 {
            out.push(u8::try_from((value >> (bits - 8)) & 0xff).unwrap());
            bits -= 8;
        }
    }
    out
}

#[test]
fn two_step_sign_in() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let token = phone.token.clone();
    let (status, setup) = server.json("POST", "/api/two-step/setup", token.as_deref(), json!({}));
    assert_eq!(status, 200, "{setup}");
    let secret = decode_base32(setup["secret"].as_str().unwrap());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let code = ensydo_server::two_step::totp_at(&secret, step - 1);
    let (status, body) = server.json(
        "POST",
        "/api/two-step/confirm",
        token.as_deref(),
        json!({ "code": code }),
    );
    assert_eq!(status, 200, "{body}");

    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let wrong = {
        let good = ensydo_server::two_step::totp_at(&secret, step + 1);
        // Any six digits that aren't an accepted code.
        if good == "000000" { "000001" } else { "000000" }
    };
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: challenge.clone(),
            code: wrong.into(),
        },
    );
    assert_eq!(failed(&out), "wrong_code");
    let now = other.now();
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge,
            code: good.into(),
        },
    );
    signed_in(&out);
}

#[test]
fn delete_account() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, email) = signed_up(&server, &clock, "one", true);
    let now = phone.now();
    let lists: Vec<Handover> = Vec::new();
    let out = phone.account(
        &server,
        AccountEvent::DeleteAccount {
            now,
            email: email.clone(),
            password: PW.as_str().into(),
            lists,
        },
    );
    assert_eq!(out, Outcome::Deleted);
    let mut again = Phone::new(&clock, "two");
    assert_eq!(
        failed(&again.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
}

/// Signs `phone` up as `name` (synced, with a task); the recovery key and the master key
/// as an outside reader gets them (the server's blob, opened with the recovery key).
fn signed_up_with_keys(server: &Server, clock: &Clock, name: &str) -> (Phone, String, Key) {
    let email = email(name);
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email, &PW);
    let recovery = signed_in(&out).1.expect("a recovery key").to_owned();
    assert_eq!(phone.open(server), None);
    assert_eq!(
        phone.write(server, TASK, json!({ "title": "x", "order": "a" })),
        None
    );
    assert_eq!(phone.sync(server), None);
    let (status, body) = server.json("GET", "/api/keys", phone.token.as_deref(), Value::Null);
    assert_eq!(status, 200, "{body}");
    let blob: KeyBlob = serde_json::from_value(body["blob"].clone()).unwrap();
    let master = unwrap_recovery_slot(&blob.recovery, &recovery).unwrap();
    let master: [u8; 32] = master.as_slice().try_into().unwrap();
    (phone, email, Zeroizing::new(master))
}

#[test]
fn change_password_with_the_master_key_from_the_secrets() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email, master) = signed_up_with_keys(&server, &clock, "one");
    // A core that never ran an account flow: the shell hands it the master key and the session.
    let mut phone = Phone::with_master_key(&clock, "same", Some(master));
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    assert_eq!(phone.open(&server), None);
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(out, Outcome::PasswordChanged);
    let mut other = Phone::new(&clock, "two");
    assert_eq!(
        failed(&other.sign_in(&server, &email, &PW)),
        "invalid_credentials"
    );
    signed_in(&other.sign_in(&server, &email, &NEW_PW));
    assert_eq!(other.open(&server), None);
    assert_eq!(other.sync(&server), None);
    assert_eq!(other.title(TASK), Some(json!("x")));
}

#[test]
fn change_password_without_the_master_key_is_locked() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (first, email) = signed_up(&server, &clock, "one", true);
    let mut phone = Phone::new(&clock, "same");
    phone.token = first.token.clone();
    phone.user_id = first.user_id.clone();
    let now = phone.now();
    let out = phone.account(
        &server,
        AccountEvent::ChangePassword {
            now,
            email: email.clone(),
            current: PW.as_str().into(),
            next: NEW_PW.as_str().into(),
        },
    );
    assert_eq!(failed(&out), "locked");
    let mut other = Phone::new(&clock, "two");
    signed_in(&other.sign_in(&server, &email, &PW));
    assert_eq!(
        failed(&Phone::new(&clock, "three").sign_in(&server, &email, &NEW_PW)),
        "invalid_credentials"
    );
}

#[test]
fn sign_in_with_a_wrong_password() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (_phone, email) = signed_up(&server, &clock, "one", true);
    let mut other = Phone::new(&clock, "two");
    let out = other.sign_in(&server, &email, &WRONG_PW);
    assert_eq!(failed(&out), "invalid_credentials");
    assert_eq!(other.token, None);
}

#[test]
fn forced_sign_out_offline_clears_the_store() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (mut phone, _) = signed_up(&server, &clock, "one", false);
    assert!(phone.title(TASK).is_some());
    phone.offline = true;
    let now = phone.now();
    let out = phone.account(&server, AccountEvent::SignOut { now, force: true });
    assert_eq!(out, Outcome::SignedOut);
    assert_eq!(phone.store.get_meta("sealedMasterKey").unwrap(), None);
    assert_eq!(phone.title(TASK), None);
}

/// Turns two-step on for `phone`'s account; the secret.
fn enable_two_step(server: &Server, phone: &Phone) -> Vec<u8> {
    let token = phone.token.as_deref();
    let (status, setup) = server.json("POST", "/api/two-step/setup", token, json!({}));
    assert_eq!(status, 200, "{setup}");
    let secret = decode_base32(setup["secret"].as_str().unwrap());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let code = ensydo_server::two_step::totp_at(&secret, step - 1);
    let (status, body) = server.json(
        "POST",
        "/api/two-step/confirm",
        token,
        json!({ "code": code }),
    );
    assert_eq!(status, 200, "{body}");
    secret
}

#[test]
fn two_step_retries_after_unreachable() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let secret = enable_two_step(&server, &phone);
    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    other.offline = true;
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: challenge.clone(),
            code: good.clone().into(),
        },
    );
    assert_eq!(failed(&out), "unreachable");
    other.offline = false;
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge,
            code: good.into(),
        },
    );
    signed_in(&out);
}

#[test]
fn two_step_with_another_challenge_is_no_sign_in() {
    let Some(server) = Server::start() else {
        return;
    };
    let clock = Clock::new();
    let (phone, email) = signed_up(&server, &clock, "one", true);
    let secret = enable_two_step(&server, &phone);
    let mut other = Phone::new(&clock, "two");
    let Outcome::TwoStep { challenge } = other.sign_in(&server, &email, &PW) else {
        panic!("no two-step")
    };
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let good = ensydo_server::two_step::totp_at(&secret, step + 1);
    let now = other.now();
    let out = other.account(
        &server,
        AccountEvent::TwoStep {
            now,
            challenge: format!("{challenge}-other"),
            code: good.into(),
        },
    );
    assert_eq!(failed(&out), "no_sign_in");
}
