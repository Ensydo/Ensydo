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
//! them). No screenshot: the native app has no redaction for one.
//!
//! The flow ends in one [`SyncOp::Done`] for [`Call::Feedback`]: sent, later (offline, too many,
//! the server away) or refused for good (an address it doesn't take).

use std::rc::Rc;

use ensydo_kernel::encoding::to_base64_url;
use ensydo_kernel::ids::new_id;
use ensydo_kernel::random::Random as _;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Api;
use crate::features::sync::{self, Call, Engine};

/// The meta key of this device's reply key.
pub const KEY: &str = "feedbackKey";
/// `FEEDBACK_TEXT_MAX`.
pub const TEXT_MAX: usize = 8000;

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
    },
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

/// How a send ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// The server took it.
    Sent,
    /// Not now: offline, too many, or the server is away. The text stays to send again.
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
    } = event;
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
    let Event::Send {
        server,
        home,
        local,
        ..
    } = event;
    !*local && same_server(home, server)
}

/// What a status means: 2xx sent; 429, 5xx or none later; another 4xx refused for good.
#[must_use]
pub fn outcome(status: Option<u16>) -> Outcome {
    match status {
        Some(s) if (200..300).contains(&s) => Outcome::Sent,
        Some(s) if s != 429 && (400..500).contains(&s) => Outcome::Refused,
        _ => Outcome::Later,
    }
}

/// Handles an [`Event`]: runs its flow on the engine (its store keeps the reply key).
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let Event::Send { now, .. } = event;
    let api = Api::new(host.bridge());
    host.run_task(now, fx, move |engine| async move {
        let (outcome, error) = match send(engine, &api, &event).await {
            Ok(o) => (o, None),
            Err(e) => (Outcome::Later, Some(e)),
        };
        vec![Effect::Sync(SyncOp::Done {
            call: Call::Feedback { outcome },
            error,
        })]
    });
}

/// The flow: the reply key (made once), the body, the request.
async fn send(engine: Option<Rc<Engine>>, api: &Api, event: &Event) -> Result<Outcome, String> {
    let engine = engine.ok_or_else(|| "the engine isn't open".to_owned())?;
    let storage = &engine.storage;
    let key = match storage.get_meta(KEY).await.map_err(|e| e.to_string())? {
        Some(k) if !k.is_empty() => k,
        _ => {
            let k = to_base64_url(&ShellRandom(&engine.shell).array::<32>());
            storage.set_meta(KEY, &k).await.map_err(|e| e.to_string())?;
            k
        }
    };
    let id = new_id(&mut ShellRandom(&engine.shell));
    let signed_in = signed_in_there(event);
    let Some(body) = body(event, &id, &key, signed_in) else {
        return Err("empty".to_owned());
    };
    let status = if signed_in {
        api.fetch(Method::Post, "/feedback", Some(&body))
            .await
            .ok()
            .map(|(s, _)| s)
    } else {
        let Event::Send { server, .. } = event;
        api.post_anonymous(Some(server), "/feedback", &body).await
    };
    Ok(outcome(status))
}
