//! Send feedback (`features::feedback`, ouzTWmji; VGdZPQAR) on a core whose engine a [`World`]
//! answers like a store and a server: the body is the web's new thread (`NewFeedbackSchema`,
//! `send-feedback.svelte.ts`) field by field; it goes with the session only when signed in on the
//! server that takes feedback, else without it to that server; the reply key is made once.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::feedback::{Device, Event as FeedbackEvent, KEY, Outcome};
use ensydo_core::features::report::{self, Crash, Event as ReportEvent};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const NOW: i64 = 1_797_418_800_000;
const HOME: &str = "https://app.ensydo.com";

/// One request to the server.
#[derive(Debug, Clone)]
struct Sent {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Value,
    anonymous: bool,
    server: Option<String>,
}

/// The shell: a store answering at once, a server answering `/feedback` with `status`.
struct World {
    core: Core,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    status: u16,
    offline: bool,
    sent: Vec<Sent>,
}

impl World {
    fn new() -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            status: 201,
            offline: false,
            sent: Vec::new(),
        };
        w.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: "u1".into(),
            before_merge: false,
        }));
        w.settle();
        w.notes.clear();
        w
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, _) => {}
            }
        }
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                other => panic!("not a storage or server request: {other:?}"),
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            headers,
            body,
            anonymous,
            server,
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        self.sent.push(Sent {
            method: serde_json::to_value(method)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned(),
            path: path.clone(),
            headers: headers.clone(),
            body: serde_json::from_slice(body).unwrap_or(Value::Null),
            anonymous: *anonymous,
            server: server.clone(),
        });
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        Answer::Response {
            status: self.status,
            body: serde_json::to_vec(&json!({"id": "x"})).unwrap(),
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        match op {
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|_| None).collect(),
            },
            StorageOp::Versions => Answer::Versions {
                versions: Vec::new(),
            },
            StorageOp::BySpace { .. }
            | StorageOp::All
            | StorageOp::Tagged { .. }
            | StorageOp::ListRecords
            | StorageOp::ChildrenOf { .. }
            | StorageOp::Dirty
            | StorageOp::Pending => Answer::Records {
                records: Vec::new(),
            },
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Sends `e`; how it ended, and the error if any.
    fn send(&mut self, e: FeedbackEvent) -> (Outcome, Option<String>) {
        self.notes.clear();
        self.event(Event::Feedback(e));
        self.settle();
        let notes = std::mem::take(&mut self.notes);
        notes
            .iter()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::Feedback { outcome },
                    error,
                } => Some((*outcome, error.clone())),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no feedback note: {notes:?}"))
    }
}

fn device() -> Device {
    Device {
        version: "2026.12.3".into(),
        platform: "Android 15 (Android app)".into(),
        device: Some("Pixel 8".into()),
        language: "de (de-DE)".into(),
    }
}

/// A send from a local profile, with device info and an address.
fn local_send() -> FeedbackEvent {
    FeedbackEvent::Send {
        now: NOW,
        server: HOME.into(),
        home: String::new(),
        local: true,
        text: "  The list jumps when I swipe.  ".into(),
        locale: "de".into(),
        device: Some(device()),
        email: Some(" me@example.com ".into()),
    }
}

#[test]
fn local_mode_sends_the_web_s_new_thread_without_the_session_to_the_feedback_server() {
    let mut w = World::new();
    assert_eq!(w.send(local_send()), (Outcome::Sent, None));
    let [sent] = &w.sent[..] else {
        panic!("one request: {:?}", w.sent)
    };
    assert_eq!(sent.method, "POST");
    assert_eq!(sent.path, "/feedback");
    assert!(sent.anonymous, "sent with the session");
    assert_eq!(sent.server.as_deref(), Some(HOME));
    assert_eq!(
        sent.headers,
        [("content-type".to_owned(), "application/json".to_owned())]
    );
    let key = w.meta[KEY].clone();
    // 32 random bytes, base64url without padding (`FeedbackKeySchema`).
    assert_eq!(key.len(), 43);
    assert!(
        key.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    );
    let id = sent.body["id"].as_str().unwrap().to_owned();
    assert_eq!(id.len(), 36);
    assert_eq!(id.as_bytes()[14], b'4', "a UUIDv4: {id}");
    // The web's `Outgoing` thread without `kind` and `at`, plus the key: field by field.
    assert_eq!(
        sent.body,
        json!({
            "id": id,
            "text": "The list jumps when I swipe.",
            "locale": "de",
            "mode": "local",
            "device": {
                "version": "2026.12.3",
                "platform": "Android 15 (Android app)",
                "device": "Pixel 8",
                "language": "de (de-DE)",
                "errors": [],
            },
            "email": "me@example.com",
            "key": key,
        })
    );
}

#[test]
fn the_reply_key_is_made_once_and_each_thread_gets_its_own_id() {
    let mut w = World::new();
    w.send(local_send());
    w.send(local_send());
    let [a, b] = &w.sent[..] else {
        panic!("two requests: {:?}", w.sent)
    };
    assert_eq!(a.body["key"], b.body["key"]);
    assert_eq!(a.body["key"], json!(w.meta[KEY]));
    assert_ne!(a.body["id"], b.body["id"]);
}

#[test]
fn signed_in_on_the_feedback_server_the_session_goes_along_and_no_address() {
    let mut w = World::new();
    let e = FeedbackEvent::Send {
        now: NOW,
        server: HOME.into(),
        home: "https://App.Ensydo.com/".into(),
        local: false,
        text: "Hi".into(),
        locale: "en".into(),
        device: None,
        email: Some("me@example.com".into()),
    };
    assert_eq!(w.send(e), (Outcome::Sent, None));
    let sent = &w.sent[0];
    assert!(!sent.anonymous);
    assert_eq!(sent.server, None);
    let key = w.meta[KEY].clone();
    // No device info when it's off, no address: the account's goes.
    assert_eq!(
        sent.body,
        json!({"id": sent.body["id"], "text": "Hi", "locale": "en", "mode": "synced", "key": key})
    );
}

#[test]
fn signed_in_elsewhere_it_goes_to_the_feedback_server_without_the_session() {
    let mut w = World::new();
    let e = FeedbackEvent::Send {
        now: NOW,
        server: HOME.into(),
        home: "https://tasks.example.org".into(),
        local: false,
        text: "Hi".into(),
        locale: "en".into(),
        device: Some(Device {
            device: None,
            ..device()
        }),
        email: None,
    };
    w.send(e);
    let sent = &w.sent[0];
    assert!(sent.anonymous);
    assert_eq!(sent.server.as_deref(), Some(HOME));
    assert_eq!(sent.body["mode"], "synced");
    // No model: no `device` field in the device info (the web's `platform()`).
    assert_eq!(
        sent.body["device"],
        json!({"version": "2026.12.3", "platform": "Android 15 (Android app)",
               "language": "de (de-DE)", "errors": []})
    );
    assert!(sent.body.get("email").is_none());
}

#[test]
fn what_the_answer_means() {
    let mut w = World::new();
    w.status = 200;
    assert_eq!(w.send(local_send()).0, Outcome::Sent);
    w.status = 429;
    assert_eq!(w.send(local_send()).0, Outcome::Later);
    w.status = 503;
    assert_eq!(w.send(local_send()).0, Outcome::Later);
    w.status = 400;
    assert_eq!(w.send(local_send()).0, Outcome::Refused);
    w.offline = true;
    assert_eq!(w.send(local_send()).0, Outcome::Later);
}

#[test]
fn nothing_goes_without_text() {
    let mut w = World::new();
    let e = FeedbackEvent::Send {
        now: NOW,
        server: HOME.into(),
        home: String::new(),
        local: true,
        text: "   ".into(),
        locale: "en".into(),
        device: None,
        email: None,
    };
    let (outcome, error) = w.send(e);
    assert_eq!(outcome, Outcome::Later);
    assert!(error.is_some());
    assert!(w.sent.is_empty());
}

#[test]
fn the_shell_s_json() {
    let e: FeedbackEvent = serde_json::from_value(json!({
        "event": "send", "now": NOW, "server": HOME, "home": "", "local": true,
        "text": "x", "locale": "en",
        "device": {"version": "1", "platform": "Android 15 (Android app)", "language": "en (en-US)"}
    }))
    .unwrap();
    assert!(matches!(
        e,
        FeedbackEvent::Send {
            device: Some(_),
            email: None,
            ..
        }
    ));
    let note = serde_json::to_value(Call::Feedback {
        outcome: Outcome::Refused,
    })
    .unwrap();
    assert_eq!(note, json!({"call": "feedback", "outcome": "refused"}));
}

// The crash report (`features::report`), the web's `asked-report.ts` for a crash.

fn crash() -> Crash {
    Crash {
        place: "app".into(),
        name: "java.lang.NullPointerException".into(),
        message: "Can't open \"Buy milk\" for me@example.com {\"title\":\"x\"}\n  again".into(),
        frames: vec![
            "at com.ensydo.nativeapp.ui.TaskCard.open(TaskCard.kt:120)".into(),
            "Caused by: something".into(),
            "  at android.os.Handler.dispatchMessage(Handler.java:99)".into(),
        ],
        cause: false,
        at: NOW,
        uptime: 12_345,
    }
}

#[test]
fn a_crash_report_holds_only_the_web_s_fields_cleaned() {
    assert_eq!(
        report::build(&crash(), "2026.12.3"),
        json!({
            "kind": "crash app java.lang.nullpointerexception taskcard.kt:120",
            "source": "crash",
            "where": "app",
            // Redacted, the quoted title and the braced object out, one line.
            "message": "java.lang.NullPointerException: Can't open \"…\" for <email> {…} again",
            "stack": [
                "at com.ensydo.nativeapp.ui.TaskCard.open(TaskCard.kt:120)",
                "at android.os.Handler.dispatchMessage(Handler.java:99)",
            ],
            "version": "2026.12.3",
            "platform": "android",
            "screen": "/other",
            "at": NOW,
            "uptime": 12_345,
        })
    );
    // A crash the system noted (native, not responding): its place, nothing more.
    let native = report::build(
        &Crash {
            place: "native".into(),
            at: NOW,
            ..Crash::default()
        },
        "2026.12.3",
    );
    assert_eq!(native["kind"], "crash native");
    assert_eq!(native["message"], "");
    assert_eq!(native["stack"], json!([]));
}

#[test]
fn only_the_runtime_s_own_messages_go_never_content() {
    let report = |name: &str, message: &str, cause: bool| {
        report::build(
            &Crash {
                place: "app".into(),
                name: name.into(),
                message: message.into(),
                cause,
                at: NOW,
                ..Crash::default()
            },
            "2026.12.3",
        )["message"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    // A JVM's message carries content without quotes: only the error's name goes.
    assert_eq!(
        report(
            "org.json.JSONException",
            "Value Call Dr Weber about results at title of type java.lang.String cannot be converted to JSONObject",
            false
        ),
        "org.json.JSONException"
    );
    assert_eq!(
        report(
            "org.json.JSONException",
            "Unterminated string at character 60 of [{\"title\":\"Call Dr Weber\",\"note\":\"results",
            false
        ),
        "org.json.JSONException"
    );
    assert_eq!(
        report(
            "java.io.FileNotFoundException",
            "/data/user/0/com.ensydo.nativeapp/files/Tax return 2025.pdf: open failed: ENOENT",
            false
        ),
        "java.io.FileNotFoundException"
    );
    // A wrapper's message is its cause's, even for a kind that's safe on its own.
    assert_eq!(
        report(
            "java.lang.RuntimeException",
            "java.io.FileNotFoundException: /data/user/0/com.ensydo.nativeapp/files/Tax return 2025.pdf: open failed: ENOENT",
            true
        ),
        "java.lang.RuntimeException"
    );
    assert_eq!(
        report(
            "java.lang.NullPointerException",
            "Value Call Dr Weber",
            true
        ),
        "java.lang.NullPointerException"
    );
    // The runtime's own words about our code go.
    assert_eq!(
        report(
            "java.lang.IndexOutOfBoundsException",
            "Index 5 out of bounds for length 3",
            false
        ),
        "java.lang.IndexOutOfBoundsException: Index 5 out of bounds for length 3"
    );
}

#[test]
fn messages_and_names_are_cleaned_as_the_web_cleans_them() {
    assert_eq!(report::clean_message("can't read 'x'"), "can't read '…'");
    assert_eq!(report::clean_message("a «b» c"), "a «…» c");
    assert_eq!(report::clean_message(&"x".repeat(400)).len(), 300);
    assert_eq!(report::our_name("Hello, World!", 60), "hello world");
    assert_eq!(report::our_name("!!", 60), "-");
}

impl World {
    fn report(&mut self, local: bool, send: bool) -> (Value, Option<bool>) {
        self.notes.clear();
        self.event(Event::Report(ReportEvent::Report {
            now: NOW,
            local,
            version: "2026.12.3".into(),
            crash: crash(),
            send,
        }));
        self.settle();
        let notes = std::mem::take(&mut self.notes);
        notes
            .iter()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::Report { report, sent },
                    error: None,
                } => Some((report.clone(), *sent)),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no report note: {notes:?}"))
    }
}

#[test]
fn a_yes_sends_the_report_without_the_session_to_the_app_s_server() {
    let mut w = World::new();
    w.status = 204;
    let (shown, sent) = w.report(false, false);
    assert_eq!(sent, None);
    assert!(w.sent.is_empty(), "only built: nothing goes");
    let (report, sent) = w.report(false, true);
    assert_eq!(sent, Some(true));
    assert_eq!(report, shown);
    let [request] = &w.sent[..] else {
        panic!("one request: {:?}", w.sent)
    };
    assert_eq!(request.path, "/problem-reports");
    assert!(request.anonymous);
    assert_eq!(request.server, None);
    assert_eq!(request.body, json!({ "reports": [shown] }));
    w.offline = true;
    assert_eq!(w.report(false, true).1, Some(false));
}

#[test]
fn local_mode_never_sends_a_report() {
    let mut w = World::new();
    assert_eq!(w.report(true, true).1, None);
    assert!(w.sent.is_empty());
}
