//! What this device keeps of the feedback it sent (the web's `ensydo:feedback-threads`,
//! `-outbox`, `-seen` and `-asked`): the threads with the team's replies, the messages still
//! waiting to go, the reply last seen in each thread, and when replies were last asked for.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The meta key it's all kept under.
pub const KEY: &str = "feedbackThreads";
/// Replies are asked for this long after the team's last one in a thread (`OPEN_FOR_MS`).
pub const OPEN_FOR_MS: i64 = 30 * 24 * 60 * 60_000;

/// One message of a thread.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Message {
    /// Its id.
    pub id: String,
    /// From the team, else the sender's.
    pub team: bool,
    /// What it says.
    pub text: String,
    /// When (ISO).
    pub at: String,
    /// Still in the outbox.
    pub waiting: bool,
    /// Refused for good: it never went (kept, so its text isn't lost).
    pub failed: bool,
    /// A screenshot went with it.
    pub screenshot: bool,
    /// An error went with it.
    pub error: bool,
}

/// One thread: what the person sent, and the answers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    /// Its id (its first message's).
    pub id: String,
    /// `waiting`, `failed` (here), `sent`, `replied` or `fixed` (the server's).
    pub status: String,
    /// The version it's fixed in.
    pub fixed_in: Option<String>,
    /// When it was started (ISO).
    pub created_at: String,
    /// Its messages, oldest first.
    pub messages: Vec<Message>,
}

impl Thread {
    /// When the team last wrote.
    fn replied(&self) -> Option<&str> {
        self.messages
            .iter()
            .rfind(|m| m.team)
            .map(|m| m.at.as_str())
    }
}

/// A message waiting to go: a new thread's first (its request's body), or an answer in `thread`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outgoing {
    /// The message's id on the server.
    pub id: String,
    /// The thread it answers in; none: it starts one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<String>,
    /// The request's body.
    pub body: Value,
    /// A screenshot goes with it, kept on its own.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub screenshot: bool,
}

/// All of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Kept {
    /// The threads, newest first.
    pub threads: Vec<Thread>,
    /// What waits to go, oldest first.
    pub outbox: Vec<Outgoing>,
    /// The team's message each thread showed when it was last open.
    pub seen: BTreeMap<String, String>,
    /// When replies were last asked for (ms).
    pub asked: i64,
}

impl Kept {
    /// Read from the meta value; anything unreadable is nothing sent yet.
    #[must_use]
    pub fn parse(value: Option<&str>) -> Self {
        value
            .and_then(|v| serde_json::from_str(v).ok())
            .unwrap_or_default()
    }

    /// The threads with a reply not seen yet.
    #[must_use]
    pub fn unread(&self) -> Vec<String> {
        self.threads
            .iter()
            .filter(|t| {
                t.replied()
                    .is_some_and(|at| self.seen.get(&t.id).map(String::as_str) != Some(at))
            })
            .map(|t| t.id.clone())
            .collect()
    }

    /// The thread's newest reply was seen.
    pub fn see(&mut self, id: &str) {
        let at = self
            .threads
            .iter()
            .find(|t| t.id == id)
            .and_then(Thread::replied)
            .map(str::to_owned);
        if let Some(at) = at {
            self.seen.insert(id.to_owned(), at);
        }
    }

    /// A new thread, waiting to go, with a `screenshot` or without.
    pub fn start(&mut self, id: &str, text: &str, at: &str, body: Value, screenshot: bool) {
        let first = Message {
            screenshot,
            ..waiting(id, text, at)
        };
        self.threads.insert(
            0,
            Thread {
                id: id.to_owned(),
                status: "waiting".to_owned(),
                fixed_in: None,
                created_at: at.to_owned(),
                messages: vec![first],
            },
        );
        self.outbox.push(Outgoing {
            id: id.to_owned(),
            thread: None,
            body,
            screenshot,
        });
    }

    /// An answer in `thread`, waiting to go; whether there's such a thread.
    pub fn answer(&mut self, thread: &str, id: &str, text: &str, at: &str, body: Value) -> bool {
        let Some(t) = self.threads.iter_mut().find(|t| t.id == thread) else {
            return false;
        };
        t.messages.push(waiting(id, text, at));
        self.outbox.push(Outgoing {
            id: id.to_owned(),
            thread: Some(thread.to_owned()),
            body,
            screenshot: false,
        });
        true
    }

    /// An outgoing message was taken, or refused for good: out of the outbox, a refused one kept
    /// on the device as not sent.
    pub fn went(&mut self, id: &str, refused: bool) {
        self.outbox.retain(|o| o.id != id);
        for t in &mut self.threads {
            for m in t.messages.iter_mut().filter(|m| m.id == id) {
                m.waiting = false;
                m.failed = refused;
            }
            if t.id == id && t.status == "waiting" {
                t.status = if refused { "failed" } else { "sent" }.to_owned();
            }
        }
    }

    /// A thread refused as it was sent goes: its text is still in the form.
    pub fn drop_thread(&mut self, id: &str) {
        self.threads.retain(|t| t.id != id);
    }

    /// Whether replies are asked for: some thread waits for one, or had one since `cutoff` (ISO).
    #[must_use]
    pub fn any_open(&self, cutoff: &str) -> bool {
        self.threads
            .iter()
            .any(|t| t.status != "failed" && t.replied().is_none_or(|at| at > cutoff))
    }

    /// The server's threads, with what it doesn't have yet kept: what waits in the outbox, what
    /// it refused, and what went since it was asked (`since`, ISO; `before`: the outbox then).
    pub fn merge(&mut self, remote: Vec<Thread>, since: &str, before: &[Outgoing]) {
        let pending: BTreeSet<&str> = self
            .outbox
            .iter()
            .chain(before)
            .map(|o| o.id.as_str())
            .collect();
        let known: BTreeSet<String> = remote.iter().map(|t| t.id.clone()).collect();
        let mut merged: Vec<Thread> = self
            .threads
            .iter()
            .filter(|t| {
                !known.contains(&t.id)
                    && (pending.contains(t.id.as_str())
                        || t.status == "failed"
                        || t.created_at.as_str() >= since)
            })
            .cloned()
            .collect();
        for mut t in remote {
            if let Some(mine) = self.threads.iter().find(|x| x.id == t.id) {
                let extra: Vec<Message> = mine
                    .messages
                    .iter()
                    .filter(|m| {
                        !t.messages.iter().any(|x| x.id == m.id)
                            && (pending.contains(m.id.as_str())
                                || m.failed
                                || m.at.as_str() >= since)
                    })
                    .cloned()
                    .collect();
                t.messages.extend(extra);
            }
            merged.push(t);
        }
        self.threads = merged;
    }
}

/// The sender's message `id`, not gone yet.
fn waiting(id: &str, text: &str, at: &str) -> Message {
    Message {
        id: id.to_owned(),
        text: text.to_owned(),
        at: at.to_owned(),
        waiting: true,
        ..Message::default()
    }
}
