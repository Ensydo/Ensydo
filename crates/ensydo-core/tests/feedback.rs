//! Send feedback (`features::feedback`, ouzTWmji; VGdZPQAR) on a core whose engine a [`World`]
//! answers like a store and a server: the body is the web's new thread (`NewFeedbackSchema`,
//! `send-feedback.svelte.ts`) field by field; it goes with the session only when signed in on the
//! server that takes feedback, else without it to that server; the reply key is made once. What
//! was sent is kept with the team's replies, and what couldn't go waits and goes by itself.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::feedback::threads::Thread;
use ensydo_core::features::feedback::{
    ASK_EVERY_MS, Device, Event as FeedbackEvent, KEY, Outcome, Screenshot,
};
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
    /// The server's answers wait: [`World::settle`] leaves its requests open.
    hold: bool,
    /// What `/feedback/replies` answers.
    replies: Value,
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
            hold: false,
            replies: json!({"threads": []}),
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
        while let Some(i) = self
            .open
            .iter()
            .position(|r| !self.hold || !matches!(r.effect, Effect::Server(_)))
        {
            let r = self.open.remove(i);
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
        if path == "/feedback/replies" {
            return Answer::Response {
                status: 200,
                body: serde_json::to_vec(&self.replies).unwrap(),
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
        screenshot: None,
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
        screenshot: None,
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
        screenshot: None,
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
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
    w.status = 503;
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
    w = World::new();
    w.status = 400;
    assert_eq!(w.send(local_send()).0, Outcome::Refused);
    w.offline = true;
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
}

impl World {
    /// Runs `e`; the threads told last, and which have a reply not seen yet.
    fn threads(&mut self, e: FeedbackEvent) -> (Vec<Thread>, Vec<String>) {
        self.notes.clear();
        self.event(Event::Feedback(e));
        self.settle();
        std::mem::take(&mut self.notes)
            .into_iter()
            .rev()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::FeedbackThreads { threads, unread },
                    error: None,
                } => Some((threads, unread)),
                _ => None,
            })
            .unwrap()
    }

    fn paths(&self) -> Vec<&str> {
        self.sent.iter().map(|s| s.path.as_str()).collect()
    }
}

fn start(now: i64) -> FeedbackEvent {
    FeedbackEvent::Start {
        now,
        server: HOME.into(),
        home: String::new(),
        local: true,
    }
}

fn answer(thread: &str, text: &str) -> FeedbackEvent {
    FeedbackEvent::Answer {
        now: NOW,
        server: HOME.into(),
        home: String::new(),
        local: true,
        thread: thread.into(),
        text: text.into(),
    }
}

fn look(now: i64, thread: Option<&str>) -> FeedbackEvent {
    FeedbackEvent::Look {
        now,
        server: HOME.into(),
        thread: thread.map(Into::into),
    }
}

/// The server's thread `id` with the team's reply.
fn replied(id: &str) -> Value {
    json!({"threads": [{
        "id": id, "status": "replied", "fixedIn": null, "createdAt": "2026-12-16T10:00:00.000Z",
        "messages": [
            {"id": id, "team": false, "text": "The list jumps when I swipe.",
             "at": "2026-12-16T10:00:00.000Z", "screenshot": false, "error": false},
            {"id": "r1", "team": true, "text": "Thanks, looking.",
             "at": "2026-12-16T11:00:00.000Z", "screenshot": false, "error": false},
        ],
    }]})
}

#[test]
fn written_offline_it_waits_and_goes_once_at_the_next_start_answers_after_it() {
    let mut w = World::new();
    w.offline = true;
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
    let (threads, _) = w.threads(start(NOW));
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0].status, "waiting");
    assert!(threads[0].messages[0].waiting);
    let id = threads[0].id.clone();
    let (threads, _) = w.threads(answer(&id, " And on the web. "));
    assert_eq!(threads[0].messages[1].text, "And on the web.");
    assert!(threads[0].messages[1].waiting);

    w.sent.clear();
    w.offline = false;
    let answer_id = threads[0].messages[1].id.clone();
    w.replies = json!({"threads": [{
        "id": id, "status": "sent", "fixedIn": null, "createdAt": threads[0].created_at,
        "messages": [
            {"id": id, "team": false, "text": "The list jumps when I swipe.",
             "at": threads[0].created_at, "screenshot": false, "error": false},
            {"id": answer_id, "team": false, "text": "And on the web.",
             "at": threads[0].messages[1].at, "screenshot": false, "error": false},
        ],
    }]});
    let (threads, _) = w.threads(start(NOW + 1000));
    assert_eq!(
        w.paths(),
        [
            "/feedback".to_owned(),
            format!("/feedback/threads/{id}"),
            "/feedback/replies".to_owned()
        ]
    );
    assert_eq!(w.sent[0].body["id"], json!(id));
    assert_eq!(
        w.sent[1].body,
        json!({"key": w.meta[KEY], "messageId": answer_id, "text": "And on the web."})
    );
    assert!(w.sent.iter().all(|s| s.anonymous));
    assert_eq!(threads[0].status, "sent");
    assert!(threads[0].messages.iter().all(|m| !m.waiting && !m.failed));

    w.sent.clear();
    w.threads(start(NOW + 2000));
    assert!(w.sent.is_empty(), "nothing goes twice: {:?}", w.paths());
}

#[test]
fn a_message_refused_as_it_s_sent_leaves_no_thread_one_refused_later_is_kept_as_not_sent() {
    let mut w = World::new();
    w.status = 400;
    assert_eq!(w.send(local_send()).0, Outcome::Refused);
    assert!(w.threads(start(NOW)).0.is_empty());
    w.offline = true;
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
    w.offline = false;
    let (threads, _) = w.threads(start(NOW));
    assert_eq!(threads[0].status, "failed");
    assert!(threads[0].messages[0].failed);
    w.sent.clear();
    w.threads(look(NOW + ASK_EVERY_MS, None));
    assert!(w.sent.is_empty(), "nothing to ask about");
}

#[test]
fn the_team_s_reply_comes_unread_until_the_thread_was_open() {
    let mut w = World::new();
    w.send(local_send());
    let id = w.sent[0].body["id"].as_str().unwrap().to_owned();
    w.replies = replied(&id);
    w.sent.clear();
    let later = NOW + 60_000;
    let (threads, unread) = w.threads(look(later, None));
    let [ask] = &w.sent[..] else {
        panic!("one request: {:?}", w.sent)
    };
    assert!(ask.anonymous, "the reply key only, never the session");
    assert_eq!(ask.body, json!({"key": w.meta[KEY]}));
    assert_eq!(threads[0].status, "replied");
    assert_eq!(threads[0].messages[1].text, "Thanks, looking.");
    assert_eq!(unread, std::slice::from_ref(&id));

    let (_, unread) = w.threads(FeedbackEvent::Seen {
        now: later,
        thread: id.clone(),
    });
    assert!(unread.is_empty());
    assert_eq!(w.threads(start(later)).1, Vec::<String>::new());
}

#[test]
fn replies_are_asked_for_only_as_often_as_needed_and_while_a_thread_is_open() {
    let mut w = World::new();
    w.threads(start(NOW));
    assert!(w.sent.is_empty(), "nothing sent yet: nothing to ask");
    w.send(local_send());
    let id = w.sent[0].body["id"].as_str().unwrap().to_owned();
    w.replies = replied(&id);
    w.threads(start(NOW));
    w.sent.clear();
    w.threads(start(NOW + ASK_EVERY_MS - 1));
    w.threads(look(NOW + 59_999, None));
    assert!(w.sent.is_empty(), "asked just now: {:?}", w.paths());
    w.threads(look(NOW + 60_000, None));
    w.threads(look(NOW + 60_001, Some(&id)));
    assert_eq!(w.paths(), ["/feedback/replies", "/feedback/replies"]);
    w.sent.clear();
    // 31 days after the last reply it's over.
    w.threads(start(NOW + 31 * 24 * 60 * 60_000));
    assert!(w.sent.is_empty());
}

#[test]
fn a_refresh_keeps_what_the_server_doesn_t_have_yet() {
    let mut w = World::new();
    w.send(local_send());
    let id = w.sent[0].body["id"].as_str().unwrap().to_owned();
    w.replies = replied(&id);
    w.status = 503;
    w.threads(answer(&id, "More"));
    let (threads, _) = w.threads(look(NOW + 60_000, None));
    let texts: Vec<&str> = threads[0]
        .messages
        .iter()
        .map(|m| m.text.as_str())
        .collect();
    assert_eq!(
        texts,
        ["The list jumps when I swipe.", "Thanks, looking.", "More"]
    );
    assert!(threads[0].messages[2].waiting);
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
        screenshot: None,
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
        moved: None,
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

/// A panic of ours as the Android app notes it (`CoreDied.kt`): the place in the Rust code is its
/// first frame, so it survives the cleaning and names the report's kind.
#[test]
fn a_report_of_a_panic_in_the_core_names_its_place_in_the_code() {
    let report = report::build(
        &Crash {
            place: "app".into(),
            name: "com.ensydo.nativeapp.core.CoreDied".into(),
            frames: vec![
                "at rust.ensydo_core.src.features.report.panic(report.rs:42)".into(),
                "at com.ensydo.nativeapp.core.Driver.die(Driver.kt:9)".into(),
            ],
            at: NOW,
            ..Crash::default()
        },
        "2026.12.3",
    );
    assert_eq!(
        report["kind"],
        "crash app com.ensydo.nativeapp.core.coredied report.rs:42"
    );
    assert_eq!(report["message"], "com.ensydo.nativeapp.core.CoreDied");
    assert_eq!(
        report["stack"][0],
        "at rust.ensydo_core.src.features.report.panic(report.rs:42)"
    );
}

/// iOS tells of a crash by its kind and where in which binary it was: that survives the cleaning.
#[test]
fn an_iphone_s_report_keeps_where_in_the_app_it_was() {
    let frames = ["at Ensydo +0x1a2b3c", "at libswiftCore.dylib +0xabcdef12"];
    let report = report::build(
        &Crash {
            place: "app".into(),
            name: "EXC_BREAKPOINT SIGTRAP".into(),
            frames: frames.map(String::from).to_vec(),
            at: NOW,
            ..Crash::default()
        },
        "0.1.0",
    );
    assert_eq!(report["kind"], "crash app exc_breakpoint sigtrap");
    assert_eq!(report["message"], "EXC_BREAKPOINT SIGTRAP");
    assert_eq!(report["stack"], json!(frames));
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
fn a_move_s_report_holds_only_our_words_and_numbers() {
    let crash: Crash = serde_json::from_value(json!({
        "place": "move",
        "at": 5,
        "uptime": 9,
        "frames": ["at secret"],
        "message": "Buy milk",
        "moved": {
            "end": "failed", "reason": "read-QuotaExceededError", "step": "written", "failed": 2,
            "entries": 1204, "left": 3, "from": "2026.12.1-rc me@example.org", "android": "14 Buy milk",
        },
    }))
    .unwrap();
    assert_eq!(
        report::build(&crash, "2026.12.3"),
        json!({
            "kind": "move failed read-quotaexceedederror",
            "source": "crash",
            "where": "move",
            "message": "move failed read-quotaexceedederror, step written, failed tries 2, entries 1204, not moved 3, from 2026.12.1, android 14",
            "stack": [],
            "version": "2026.12.3",
            "platform": "android",
            "screen": "/move",
            "at": 5,
            "uptime": 0,
        })
    );
    // The server cleans it once more: nothing in it looks like a value.
    let message = report::build(&crash, "2026.12.3")["message"].clone();
    assert_eq!(report::clean_message(message.as_str().unwrap()), message);
    let end = |end: &str, left: u64| {
        let moved = json!({ "place": "move", "at": 5, "moved": { "end": end, "left": left } });
        report::build(&serde_json::from_value(moved).unwrap(), "1")["kind"].clone()
    };
    assert_eq!(end("noSpace", 0), "move no space");
    assert_eq!(end("locked", 4), "move locked");
    assert_eq!(end("done", 4), "move partly");
    assert_eq!(end("done", 0), "move done after a failure");
    // Anything typed or named in the reason is cut to letters and never longer than a word.
    assert_eq!(report::token("/data/user/0/Büro 'x'"), "datauser0brox");
    assert_eq!(report::token(&"x".repeat(90)).len(), 40);
}

#[test]
fn a_report_is_done_with_once_the_server_took_or_refused_it() {
    let went = [204, 400, 413].map(|s| report::went(Some(s)));
    assert_eq!(went, [true; 3]);
    assert!(!report::went(None));
    assert!(!report::went(Some(429)));
    assert!(!report::went(Some(502)));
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

#[test]
fn a_message_that_goes_while_replies_are_asked_for_stays() {
    use ensydo_core::features::feedback::threads::Kept;
    let mut k = Kept::default();
    k.start("a", "Hi", "2026-12-16T10:00:00.000Z", json!({}), false);
    let before = k.outbox.clone();
    k.went("a", false);
    // The server answered from before it had it.
    k.merge(Vec::new(), "2026-12-16T11:00:00.000Z", &before);
    assert_eq!(k.threads.len(), 1);
    assert_eq!(k.threads[0].status, "sent");
}

#[test]
fn a_reply_seen_while_the_network_fails_stays_seen() {
    let mut w = World::new();
    assert_eq!(w.send(local_send()).0, Outcome::Sent);
    let id = w.sent[0].body["id"].as_str().unwrap().to_owned();
    w.replies = replied(&id);
    let (_, unread) = w.threads(look(NOW, None));
    assert_eq!(unread, std::slice::from_ref(&id));
    w.hold = true;
    w.event(Event::Feedback(look(NOW + 1000, Some(&id))));
    w.settle();
    w.event(Event::Feedback(FeedbackEvent::Seen {
        now: NOW + 1000,
        thread: id.clone(),
    }));
    w.settle();
    w.notes.clear();
    w.hold = false;
    w.offline = true;
    w.settle();
    let last = w.notes.iter().rev().find_map(|n| match n {
        SyncOp::Done {
            call: Call::FeedbackThreads { unread, .. },
            ..
        } => Some(unread.clone()),
        _ => None,
    });
    assert_eq!(last, Some(Vec::new()));
}

#[test]
fn starts_while_one_sends_become_one_more_try() {
    let mut w = World::new();
    w.offline = true;
    assert_eq!(w.send(local_send()).0, Outcome::Kept);
    w.sent.clear();
    w.hold = true;
    for n in 0..4 {
        w.event(Event::Feedback(start(NOW + n)));
        w.settle();
    }
    // The first one's request fails; the network is back since.
    let hung = w.open.remove(0);
    let failed = Answer::Failed {
        message: "offline".into(),
    };
    let requests = w.core.resolve_at(hung.id.unwrap(), NOW, failed).unwrap();
    w.take(requests);
    w.offline = false;
    w.hold = false;
    w.settle();
    let tries = w.sent.iter().filter(|s| s.path == "/feedback").count();
    assert_eq!(tries, 1, "{:?}", w.paths());
    assert!(!w.meta[ensydo_core::features::feedback::threads::KEY].contains("waiting\":true"));
}

#[test]
fn an_answer_in_a_thread_that_s_gone_says_so() {
    let mut w = World::new();
    w.notes.clear();
    w.event(Event::Feedback(answer("gone", "Hi")));
    w.settle();
    assert!(
        w.notes
            .iter()
            .any(|n| matches!(n, SyncOp::Done { error: Some(_), .. }))
    );
    assert!(w.sent.is_empty());
}

#[test]
fn a_screenshot_goes_with_its_message_later_too_and_isn_t_kept_after() {
    let mut w = World::new();
    w.offline = true;
    let shot = Screenshot {
        media_type: "image/png".into(),
        data: "AAAA".into(),
    };
    let mut e = local_send();
    let FeedbackEvent::Send { screenshot, .. } = &mut e else {
        panic!("a send")
    };
    *screenshot = Some(shot);
    assert_eq!(w.send(e).0, Outcome::Kept);
    let holds = |w: &World| w.meta.iter().filter(|(_, v)| v.contains("AAAA")).count();
    assert_eq!(holds(&w), 1, "on its own, not in the threads");
    let kept = &w.meta[ensydo_core::features::feedback::threads::KEY];
    assert!(kept.contains("\"screenshot\":true"), "{kept}");

    w.offline = false;
    w.sent.clear();
    w.threads(start(NOW + 1000));
    assert_eq!(
        w.sent[0].body["screenshot"],
        json!({"type": "image/png", "data": "AAAA"})
    );
    assert_eq!(holds(&w), 0, "gone once it went");

    // Refused as it's sent: the picture goes with the thread.
    w.status = 400;
    let mut e = local_send();
    if let FeedbackEvent::Send { screenshot, .. } = &mut e {
        *screenshot = Some(Screenshot {
            media_type: "image/png".into(),
            data: "AAAA".into(),
        });
    }
    assert_eq!(w.send(e).0, Outcome::Refused);
    assert_eq!(holds(&w), 0);
}
