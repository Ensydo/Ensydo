//! Send feedback (ouzTWmji), the native apps' (the web's `send-feedback.svelte.ts`, its `send`
//! and `sendAll` for a new thread): the text, the device info when "Include device info" is on,
//! and an email address for replies from someone the team can't reach through an account. It goes
//! to the server that takes feedback (the shell's default server, app.ensydo.com), whatever server
//! or local mode the app uses, and only when the person taps Send.
//!
//! Signed in on that server, the session goes along (the account, and its email for replies);
//! anywhere else, and in local mode, it goes without the session ([`Api::post_anonymous`] to that
//! server). The device keeps a random reply key ([`KEY`], the web's `ensydo:feedback-key`); the
//! server keeps its hash only. Never task content, list names or keys: the device info is what
//! "See what's sent" shows, and the errors the web adds are none here (the app keeps no log of
//! them), and a screenshot the person added, as they blacked it out.
//!
//! What was sent is kept on the device ([`threads`]) with the team's replies. A message goes
//! through an outbox: one written offline waits there and goes at the next start or as the
//! network comes back. Replies are asked for (the reply key only, never the session) at the start,
//! at most every [`ASK_EVERY_MS`], and while Settings › Feedback is open; only while a thread
//! waits for one or had one in the last 30 days.
//!
//! A send ends in one [`SyncOp::Done`] for [`Call::Feedback`]: sent, kept (offline, too many, the
//! server away) or refused for good (an address it doesn't take). Every change of the threads is
//! told as [`Call::FeedbackThreads`], which the other events end in.

use std::cell::Cell;
use std::rc::Rc;

use ensydo_kernel::encoding::to_base64_url;
use ensydo_kernel::ids::new_id;
use ensydo_kernel::random::Random as _;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Api;
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};

pub mod threads;
use threads::{Kept, Thread};

/// The meta key of this device's reply key.
pub const KEY: &str = "feedbackKey";
/// `FEEDBACK_TEXT_MAX`.
pub const TEXT_MAX: usize = 8000;
/// How often a start asks for replies at most (the web's).
pub const ASK_EVERY_MS: i64 = 6 * 60 * 60_000;
/// How often Settings › Feedback does while it's open.
pub const LOOK_EVERY_MS: i64 = 60_000;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Send: a new thread.
    Send {
        /// The time (ms).
        now: i64,
        /// Where feedback goes: the origin of the app's default server.
        server: String,
        /// The server this app is signed in to (its origin); empty in local mode.
        home: String,
        /// Local mode (no account).
        local: bool,
        /// What the person wrote.
        text: String,
        /// The app's language (`getLocale()`).
        locale: String,
        /// "Include device info" on: what "See what's sent" shows.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        device: Option<Device>,
        /// An address for replies, typed by someone without an account there.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        email: Option<String>,
        /// A picture the person added, blacked out where they chose.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        screenshot: Option<Screenshot>,
    },
    /// An answer in one of the threads.
    Answer {
        /// The time (ms).
        now: i64,
        /// As [`Event::Send`]'s.
        server: String,
        /// As [`Event::Send`]'s.
        home: String,
        /// As [`Event::Send`]'s.
        local: bool,
        /// The thread.
        thread: String,
        /// What the person wrote.
        text: String,
    },
    /// The app started, or the network came back: what waits goes, replies are asked for.
    Start {
        /// The time (ms).
        now: i64,
        /// As [`Event::Send`]'s.
        server: String,
        /// As [`Event::Send`]'s.
        home: String,
        /// As [`Event::Send`]'s.
        local: bool,
    },
    /// Settings › Feedback is open: replies are asked for; with a `thread` open at once.
    Look {
        /// The time (ms).
        now: i64,
        /// As [`Event::Send`]'s.
        server: String,
        /// The thread opened.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        thread: Option<String>,
    },
    /// A thread is on screen: its newest reply is seen.
    Seen {
        /// The time (ms).
        now: i64,
        /// The thread.
        thread: String,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Send { now, .. }
            | Self::Answer { now, .. }
            | Self::Start { now, .. }
            | Self::Look { now, .. }
            | Self::Seen { now, .. } => *now,
        }
    }
}

/// The device info, as "See what's sent" shows it (`FeedbackDevice` without its errors).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    /// The app's version.
    pub version: String,
    /// The system and the app, e.g. `Android 15 (Android app)`.
    pub platform: String,
    /// The phone's model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// The app's language and the system's, e.g. `de (de-DE)`.
    pub language: String,
}

/// A screenshot as it goes (`FeedbackScreenshotSchema`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Screenshot {
    /// `image/png`, `image/jpeg` or `image/webp`.
    #[serde(rename = "type")]
    pub media_type: String,
    /// The picture, base64; 2 MB at most.
    pub data: String,
}

/// The meta key of message `id`'s screenshot while it waits: apart from the threads, which are
/// read and written far more often than a picture of megabytes should be. Empty once it went.
fn shot_key(id: &str) -> String {
    format!("feedbackShot:{id}")
}

/// How a send ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// The server took it.
    Sent,
    /// Not now: offline, too many, or the server is away. It's kept, and goes by itself.
    Kept,
    /// It couldn't be kept either (the store failed). The text stays to send again.
    Later,
    /// Refused for good (another 4xx): an address it doesn't take.
    Refused,
}

/// Whether two servers are the same: their origins, case and a trailing `/` aside.
fn same_server(a: &str, b: &str) -> bool {
    let origin = |s: &str| s.trim().trim_end_matches('/').to_ascii_lowercase();
    !a.trim().is_empty() && origin(a) == origin(b)
}

/// At most `max` characters of `text`.
fn cut(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// The body of `POST /api/feedback` (`NewFeedbackSchema`), field by field as the web sends it:
/// `id`, `text`, `locale`, `mode`, `device` when included, `email` when typed (and not signed in
/// there), and the reply `key`. `None` when there's nothing to send (no text).
#[must_use]
pub fn body(event: &Event, id: &str, key: &str, signed_in: bool) -> Option<Value> {
    let Event::Send {
        local,
        text,
        locale,
        device,
        email,
        ..
    } = event
    else {
        return None;
    };
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    let mut out = Map::new();
    out.insert("id".into(), json!(id));
    out.insert("text".into(), json!(cut(text, TEXT_MAX)));
    out.insert("locale".into(), json!(cut(locale, 20)));
    out.insert(
        "mode".into(),
        json!(if *local { "local" } else { "synced" }),
    );
    if let Some(d) = device {
        let mut info = Map::new();
        info.insert("version".into(), json!(cut(&d.version, 100)));
        info.insert("platform".into(), json!(cut(&d.platform, 200)));
        if let Some(model) = d.device.as_deref().filter(|m| !m.trim().is_empty()) {
            info.insert("device".into(), json!(cut(model, 200)));
        }
        info.insert("language".into(), json!(cut(&d.language, 50)));
        info.insert("errors".into(), json!([]));
        out.insert("device".into(), Value::Object(info));
    }
    // Only someone the team can't reach by their account sends an address.
    if let Some(email) = email.as_deref().map(str::trim).filter(|e| !e.is_empty())
        && !signed_in
    {
        out.insert("email".into(), json!(email));
    }
    out.insert("key".into(), json!(key));
    Some(Value::Object(out))
}

/// Whether the account goes along: signed in, not local, on the server feedback goes to.
#[must_use]
pub fn signed_in_there(event: &Event) -> bool {
    match event {
        Event::Send {
            server,
            home,
            local,
            ..
        }
        | Event::Answer {
            server,
            home,
            local,
            ..
        }
        | Event::Start {
            server,
            home,
            local,
            ..
        } => !*local && same_server(home, server),
        Event::Look { .. } | Event::Seen { .. } => false,
    }
}

/// What a status means: 2xx sent; 429, 5xx or none kept for later; another 4xx refused for good.
#[must_use]
pub fn outcome(status: Option<u16>) -> Outcome {
    match status {
        Some(s) if (200..300).contains(&s) => Outcome::Sent,
        Some(s) if s != 429 && (400..500).contains(&s) => Outcome::Refused,
        _ => Outcome::Kept,
    }
}

/// The queues: changes of what's kept, and what goes out (one sender at a time, so a message
/// never goes twice).
#[derive(Debug, Clone, Default)]
pub struct Feedback {
    changes: Rc<Turns>,
    sending: Rc<Turns>,
    starting: Rc<Cell<Starting>>,
}

/// Whether a start's sending runs, and whether another start came meanwhile: that one sends once
/// more when it's through, rather than each start queueing before a message just written.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
enum Starting {
    #[default]
    No,
    Runs,
    Again,
}

/// Ends [`Starting`] however the flow does (its engine may stop in between).
struct Started(Rc<Cell<Starting>>);

impl Drop for Started {
    fn drop(&mut self) {
        self.0.set(Starting::No);
    }
}

/// One event's flow.
struct Flow {
    engine: Rc<Engine>,
    api: Api,
    queues: Feedback,
    now: i64,
}

/// Handles an [`Event`]: runs its flow on the engine (its store keeps the key and the threads).
pub fn update(feedback: &Feedback, host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = event.now();
    let api = Api::new(host.bridge());
    let queues = feedback.clone();
    host.run_task(now, fx, move |engine| async move {
        let sends = matches!(event, Event::Send { .. });
        let ran = match engine {
            Some(engine) => {
                let flow = Flow {
                    engine,
                    api,
                    queues,
                    now,
                };
                flow.run(&event).await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        let (outcome, kept, error) = match ran {
            Ok((outcome, kept)) => (outcome, Some(kept), None),
            Err(e) => (Outcome::Later, None, Some(e)),
        };
        let mut out: Vec<Effect> = kept.iter().map(told).collect();
        if sends || error.is_some() {
            let call = if sends {
                Call::Feedback { outcome }
            } else {
                Call::FeedbackThreads {
                    threads: Vec::new(),
                    unread: Vec::new(),
                }
            };
            out.push(Effect::Sync(SyncOp::Done { call, error }));
        }
        out
    });
}

/// The threads as they are now, for the shell.
fn told(kept: &Kept) -> Effect {
    Effect::Sync(SyncOp::Done {
        call: Call::FeedbackThreads {
            threads: kept.threads.clone(),
            unread: kept.unread(),
        },
        error: None,
    })
}

/// `ms` as the threads' times are written.
fn iso(ms: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
    iso_string(ms as f64).map_err(|e| e.to_string())
}

impl Flow {
    async fn run(&self, event: &Event) -> Result<(Outcome, Kept), String> {
        match event {
            Event::Send {
                server,
                text,
                screenshot,
                ..
            } => {
                let key = self.key().await?;
                let id = self.id();
                let signed_in = signed_in_there(event);
                let body = body(event, &id, &key, signed_in).ok_or_else(|| "empty".to_owned())?;
                let at = iso(self.now)?;
                let text = cut(text.trim(), TEXT_MAX);
                if let Some(shot) = screenshot {
                    let value = serde_json::to_string(shot).map_err(|e| e.to_string())?;
                    self.set_meta(&shot_key(&id), &value).await?;
                }
                let shot = screenshot.is_some();
                let kept = self.change(|k| k.start(&id, &text, &at, body, shot)).await;
                let kept = match kept {
                    Ok(kept) => kept,
                    // Not kept: nothing would ever send the picture, or clear it.
                    Err(e) => {
                        if shot {
                            let _ = self.set_meta(&shot_key(&id), "").await;
                        }
                        return Err(e);
                    }
                };
                self.api.tell(told(&kept));
                // Kept by now: whatever fails from here on, it goes later by itself.
                let Ok(kept) = self.send_all(server, signed_in).await else {
                    return Ok((Outcome::Kept, kept));
                };
                if kept.outbox.iter().any(|o| o.id == id) {
                    return Ok((Outcome::Kept, kept));
                }
                let refused = kept
                    .threads
                    .iter()
                    .any(|t| t.id == id && t.status == "failed");
                if refused {
                    // The form still has the text and says so; no "not sent" thread besides.
                    let kept = self.change(|k| k.drop_thread(&id)).await?;
                    return Ok((Outcome::Refused, kept));
                }
                Ok((Outcome::Sent, kept))
            }
            Event::Answer {
                server,
                thread,
                text,
                ..
            } => {
                let text = cut(text.trim(), TEXT_MAX);
                if text.is_empty() {
                    return Err("empty".to_owned());
                }
                let id = self.id();
                let at = iso(self.now)?;
                let body = json!({"key": self.key().await?, "messageId": id, "text": text});
                let mut there = false;
                let kept = self
                    .change(|k| there = k.answer(thread, &id, &text, &at, body))
                    .await?;
                self.api.tell(told(&kept));
                if !there {
                    return Err("no such thread".to_owned());
                }
                let kept = self.send_all(server, signed_in_there(event)).await?;
                Ok((Outcome::Sent, kept))
            }
            Event::Start { server, .. } => {
                self.api.tell(told(&self.read().await?));
                let starting = &self.queues.starting;
                if starting.get() != Starting::No {
                    starting.set(Starting::Again);
                    return Ok((Outcome::Sent, self.read().await?));
                }
                let _started = Started(starting.clone());
                loop {
                    starting.set(Starting::Runs);
                    self.send_all(server, signed_in_there(event)).await?;
                    let kept = self.ask(server, ASK_EVERY_MS).await?;
                    if starting.get() != Starting::Again {
                        return Ok((Outcome::Sent, kept));
                    }
                }
            }
            Event::Look { server, thread, .. } => {
                let every = if thread.is_some() { 0 } else { LOOK_EVERY_MS };
                Ok((Outcome::Sent, self.ask(server, every).await?))
            }
            Event::Seen { thread, .. } => {
                Ok((Outcome::Sent, self.change(|k| k.see(thread)).await?))
            }
        }
    }

    fn id(&self) -> String {
        new_id(&mut ShellRandom(&self.engine.shell))
    }

    /// The reply key, made once.
    async fn key(&self) -> Result<String, String> {
        let _turn = self.turn().await;
        let storage = &self.engine.storage;
        match storage.get_meta(KEY).await.map_err(|e| e.to_string())? {
            Some(k) if !k.is_empty() => Ok(k),
            _ => {
                let k = to_base64_url(&ShellRandom(&self.engine.shell).array::<32>());
                storage.set_meta(KEY, &k).await.map_err(|e| e.to_string())?;
                Ok(k)
            }
        }
    }

    async fn turn(&self) -> sync::turns::Turn {
        let turn = self.queues.changes.turn();
        turn.wait().await;
        turn
    }

    async fn read(&self) -> Result<Kept, String> {
        let value = self.engine.storage.get_meta(threads::KEY).await;
        Ok(Kept::parse(value.map_err(|e| e.to_string())?.as_deref()))
    }

    async fn set_meta(&self, key: &str, value: &str) -> Result<(), String> {
        let set = self.engine.storage.set_meta(key, value).await;
        set.map_err(|e| e.to_string())
    }

    /// The screenshot waiting with message `id`.
    async fn shot(&self, id: &str) -> Result<Option<Value>, String> {
        let value = self.engine.storage.get_meta(&shot_key(id)).await;
        let value = value.map_err(|e| e.to_string())?;
        Ok(value.and_then(|v| serde_json::from_str(&v).ok()))
    }

    /// Changes what's kept, one change at a time; never held while a request is out.
    async fn change(&self, f: impl FnOnce(&mut Kept)) -> Result<Kept, String> {
        let _turn = self.turn().await;
        let mut kept = self.read().await?;
        let before = kept.clone();
        f(&mut kept);
        if kept != before {
            let value = serde_json::to_string(&kept).map_err(|e| e.to_string())?;
            self.set_meta(threads::KEY, &value).await?;
        }
        Ok(kept)
    }

    /// Sends what waits, oldest first; stops at the first that doesn't go (offline).
    async fn send_all(&self, server: &str, signed_in: bool) -> Result<Kept, String> {
        let turn = self.queues.sending.turn();
        turn.wait().await;
        let mut kept = self.read().await?;
        while let Some(o) = kept.outbox.first() {
            let path = o.thread.as_ref().map_or_else(
                || "/feedback".to_owned(),
                |t| format!("/feedback/threads/{t}"),
            );
            let mut body = o.body.clone();
            if o.screenshot
                && let Some(shot) = self.shot(&o.id).await?
                && let Some(fields) = body.as_object_mut()
            {
                fields.insert("screenshot".to_owned(), shot);
            }
            let status = if signed_in {
                self.api
                    .fetch(Method::Post, &path, Some(&body))
                    .await
                    .ok()
                    .map(|(s, _)| s)
            } else {
                self.api.post_anonymous(Some(server), &path, &body).await
            };
            let refused = match outcome(status) {
                Outcome::Sent => false,
                Outcome::Refused => true,
                Outcome::Kept | Outcome::Later => break,
            };
            let (id, shot) = (o.id.clone(), o.screenshot);
            if shot {
                // Before its message goes from the outbox, which is all that still knows the picture.
                // Best effort: the server has the message, so this can't make it unsent.
                let _ = self.set_meta(&shot_key(&id), "").await;
            }
            kept = self.change(|k| k.went(&id, refused)).await?;
            self.api.tell(told(&kept));
        }
        // As it is now: replies may have come, or been seen, while a request was out.
        self.read().await
    }

    /// Asks for replies, only while a thread is open and at most every `every` ms.
    async fn ask(&self, server: &str, every: i64) -> Result<Kept, String> {
        let kept = self.read().await?;
        let since = iso(self.now)?;
        let due = self.now.saturating_sub(kept.asked) >= every;
        if !due || !kept.any_open(&iso(self.now - threads::OPEN_FOR_MS)?) {
            return Ok(kept);
        }
        let body = json!({"key": self.key().await?});
        let answer = self
            .api
            .ask_anonymous(Some(server), "/feedback/replies", &body)
            .await;
        let Some((status, body)) = answer else {
            return self.read().await; // Offline: the next start asks again.
        };
        let remote = body
            .get("threads")
            .cloned()
            .and_then(|t| serde_json::from_value::<Vec<Thread>>(t).ok());
        let Some(remote) = remote.filter(|_| (200..300).contains(&status)) else {
            return self.read().await;
        };
        let now = self.now;
        self.change(|k| {
            k.asked = now;
            k.merge(remote, &since, &kept.outbox);
        })
        .await
    }
}
