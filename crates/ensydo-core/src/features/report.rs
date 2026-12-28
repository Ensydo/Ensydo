//! "Something went wrong. Send a report?" after a crash (8hkzzCvi), the native apps' (the web's
//! `asked-report.ts`, its builder, and `asked-report.svelte.ts`, its send): one report is that one
//! error: what kind it was, its message and stack frames, the app's version and platform, and two
//! timings. **Never task details**: only these fields, the message redacted with every quoted and
//! braced value taken out, only the stack's frames. What [`build`] returns is exactly what's sent,
//! and the app's "What's in it" shows it first.
//!
//! The app asks once for each crash (its crash card), sends without asking with Always send crash
//! reports on, and never in local mode (no server): it goes to the app's server's
//! `POST /api/problem-reports` without the session ([`Api::post_anonymous`]), tied to no one.
//!
//! The same report for the older Android app's data that couldn't be taken over ([`Moved`],
//! SLPcqq4V): fixed words and numbers of ours only. Where that fails the app has no core running, so
//! the shell builds it with [`build`], sends it once the person said so, and [`went`] says how it
//! ended.
//!
//! Each event ends in one [`SyncOp::Done`] for [`Call::Report`]: the report, and whether it went.

use ensydo_kernel::redact::redact;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Api;
use crate::features::sync::{self, Call};

const MAX_MESSAGE: usize = 300;
const MAX_FRAMES: usize = 30;
const MAX_FRAME: usize = 200;
/// The platform a crash's report names.
const PLATFORM: &str = if cfg!(target_os = "ios") {
    "ios"
} else {
    "android"
};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The report of a crash: only built (for "What's in it"), or built and sent (a yes, or
    /// Always send crash reports). Never sent in local mode.
    Report {
        /// The time (ms).
        now: i64,
        /// Local mode: nothing goes.
        local: bool,
        /// The app's version.
        version: String,
        /// The crash, as the app noted it.
        crash: Crash,
        /// Send it.
        send: bool,
    },
}

/// A crash as the app noted it before the process ended.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Crash {
    /// Where: `app` (an uncaught exception; on iOS any crash), `native`, `anr`.
    pub place: String,
    /// The error's name (its class), none when unknown.
    #[serde(default)]
    pub name: String,
    /// Its message, as thrown: sent only for [`MESSAGE_SAFE`] errors without a cause.
    #[serde(default)]
    pub message: String,
    /// It wraps another error (its message would carry that one's).
    #[serde(default)]
    pub cause: bool,
    /// Its stack's frames, `at …` each.
    #[serde(default)]
    pub frames: Vec<String>,
    /// When it happened (ms).
    pub at: i64,
    /// How long the app had been open (ms).
    #[serde(default)]
    pub uptime: i64,
    /// Not a crash: the move from the older Android app didn't go as it should.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moved: Option<Moved>,
}

/// How the move from the older Android app went, as the app noted it: no names, no addresses, no
/// keys, nothing of what was moved but how much.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    /// How it ended.
    pub end: MoveEnd,
    /// The kind of failure ([`token`]), the last one's when it worked after one; empty: none.
    #[serde(default)]
    pub reason: String,
    /// How far it got ([`token`]).
    #[serde(default)]
    pub step: String,
    /// How many tries failed.
    #[serde(default)]
    pub failed: u32,
    /// How many entries the old app had, 0 when nobody could count them.
    #[serde(default)]
    pub entries: u64,
    /// How many of them weren't moved.
    #[serde(default)]
    pub left: u64,
    /// The old app's version.
    #[serde(default)]
    pub from: String,
    /// Android's version.
    #[serde(default)]
    pub android: String,
}

/// How a move ended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveEnd {
    /// It didn't work.
    #[default]
    Failed,
    /// The phone is too full.
    NoSpace,
    /// The old data doesn't open.
    Locked,
    /// It worked, or most of it did.
    Done,
}

/// The errors whose message can't hold what a person wrote: the runtime's own words about our
/// code (a null, an index, a cast, a sum). Every other error's message is left out: a JVM
/// message often carries content without quotes (a JSON value, a file's name), which
/// [`clean_message`] can't find.
pub const MESSAGE_SAFE: &[&str] = &[
    "java.lang.NullPointerException",
    "kotlin.KotlinNullPointerException",
    "java.lang.IndexOutOfBoundsException",
    "java.lang.ArrayIndexOutOfBoundsException",
    "java.lang.StringIndexOutOfBoundsException",
    "java.lang.ClassCastException",
    "java.lang.ArithmeticException",
    "java.util.ConcurrentModificationException",
];

/// Whether a crash's message may go: a [`MESSAGE_SAFE`] error that wraps none.
#[must_use]
pub fn message_safe(name: &str, cause: bool) -> bool {
    !cause && MESSAGE_SAFE.contains(&name)
}

/// A name of ours: only `[a-z0-9 :._-]`, so nothing a person typed can pass whole (`ourName`).
#[must_use]
pub fn our_name(text: &str, max: usize) -> String {
    let out: String = text
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || " :._-".contains(*c))
        .take(max)
        .collect();
    if out.is_empty() { "-".to_owned() } else { out }
}

/// One word of ours (a kind of failure, a step): only `[a-z0-9-]`, at most 40.
#[must_use]
pub fn token(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
        .take(40)
        .collect()
}

/// A version's number only: `[0-9.]`, at most 20.
fn number(text: &str) -> String {
    text.chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .take(20)
        .collect()
}

/// A move's report in one line, and its kind: the end, the reason and the step.
fn move_words(m: &Moved) -> (String, String) {
    let end = match m.end {
        MoveEnd::Failed => "failed",
        MoveEnd::NoSpace => "no space",
        MoveEnd::Locked => "locked",
        MoveEnd::Done if m.left > 0 => "partly",
        MoveEnd::Done => "done after a failure",
    };
    let reason = token(&m.reason);
    let what = if reason.is_empty() {
        end.to_owned()
    } else {
        format!("{end} {reason}")
    };
    let or = |v: String| if v.is_empty() { "-".to_owned() } else { v };
    let message = format!(
        "move {what}, step {}, failed tries {}, entries {}, not moved {}, from {}, android {}",
        or(token(&m.step)),
        m.failed,
        m.entries,
        m.left,
        or(number(&m.from)),
        or(number(&m.android)),
    );
    (format!("move {what}"), message)
}

/// At most `max` UTF-16 units of `text` (JS's `slice`), never half a character.
fn slice16(text: &str, max: usize) -> String {
    let mut n = 0;
    text.chars()
        .take_while(|c| {
            n += c.len_utf16();
            n <= max
        })
        .collect()
}

const OPEN: &str = "\"'`“‘«„";
const CLOSE: &str = "\"'`”’»“";

fn word(c: Option<char>) -> bool {
    c.is_some_and(char::is_alphanumeric)
}

/// Every quoted value as `…` between its quotes (`cleanMessage`'s first pattern): a quote opens
/// after a non-letter and closes before one, so "can't" stays a word.
fn unquote(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while let Some(&c) = chars.get(i) {
        let opens = OPEN.contains(c) && (i == 0 || !word(chars.get(i - 1).copied()));
        let close = opens
            .then(|| {
                (i + 1..chars.len())
                    .take_while(|&j| chars.get(j) != Some(&'\n'))
                    .find(|&j| {
                        chars.get(j).is_some_and(|d| CLOSE.contains(*d))
                            && !word(chars.get(j + 1).copied())
                    })
            })
            .flatten();
        match close {
            Some(j) => {
                out.push(c);
                out.push('…');
                out.extend(chars.get(j));
                i = j + 1;
            }
            None => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

/// Every braced value as `{…}` (`/\{[^{}\n]*\}/g`): an object printed as JSON.
fn unbrace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('{') {
        let (before, from) = rest.split_at(at);
        out.push_str(before);
        let inner = from.get(1..).unwrap_or_default();
        match inner.find(['{', '}', '\n']) {
            Some(end) if inner.as_bytes().get(end) == Some(&b'}') => {
                out.push_str("{…}");
                rest = inner.get(end + 1..).unwrap_or_default();
            }
            _ => {
                out.push('{');
                rest = inner;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Message text as sent (`cleanMessage`): redacted, quoted and braced values out, whitespace
/// as one space, cut short.
#[must_use]
pub fn clean_message(text: &str) -> String {
    let out = unbrace(&unquote(&redact(text)));
    let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    slice16(&out, MAX_MESSAGE)
}

/// The stack's frames only (`cleanStack`, a JVM's `at …` lines), each cleaned, at most 30.
#[must_use]
pub fn clean_stack(frames: &[String]) -> Vec<String> {
    frames
        .iter()
        .map(|f| f.trim())
        .filter(|f| {
            f.strip_prefix("at")
                .is_some_and(|r| r.starts_with(char::is_whitespace))
        })
        .take(MAX_FRAMES)
        .map(|f| slice16(&clean_message(f), MAX_FRAME))
        .collect()
}

/// An error's first frame without its column (`firstFrame`): `File.kt:12`.
fn first_frame(frames: &[String]) -> String {
    let Some(frame) = frames.first() else {
        return String::new();
    };
    let tail = frame.strip_suffix(')').unwrap_or(frame);
    let mut parts: Vec<&str> = tail.rsplitn(3, ':').collect();
    parts.reverse();
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    // `file:line` or `file:line:column`.
    let (file, line) = match parts.as_slice() {
        [.., f, l, c] if digits(l) && digits(c) => (*f, *l),
        [.., f, l] if digits(l) => (*f, *l),
        _ => return String::new(),
    };
    let name: String = file
        .chars()
        .rev()
        .take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '.' || *c == '-')
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let has_ext = name
        .rsplit_once('.')
        .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty());
    if has_ext {
        format!("{name}:{line}")
    } else {
        String::new()
    }
}

/// The kind of an error (`reportKind`): where, the error's name and its first frame.
#[must_use]
pub fn kind(place: &str, name: &str, frames: &[String]) -> String {
    let parts = [
        "crash".to_owned(),
        place.to_owned(),
        our_name(name, 40),
        our_name(&first_frame(frames), 80),
    ];
    let joined = parts
        .iter()
        .filter(|p| !p.is_empty() && p.as_str() != "-")
        .cloned()
        .collect::<Vec<_>>()
        .join(" ");
    slice16(&joined, 200)
}

/// The report of a crash (`buildReport` for a `crash`): exactly `AskedReport`'s fields, each
/// cleaned, as the web sends them; the message only for [`MESSAGE_SAFE`] errors (else just the
/// error's name).
#[must_use]
pub fn build(crash: &Crash, version: &str) -> Value {
    if let Some(moved) = &crash.moved {
        let (kind, message) = move_words(moved);
        return json!({
            "kind": kind,
            // The servers know no word of its own for it.
            "source": "crash",
            "where": "move",
            "message": message,
            "stack": [],
            "version": our_name(version, 40),
            "platform": "android",
            "screen": "/move",
            "at": crash.at,
            "uptime": 0,
        });
    }
    let place = our_name(&crash.place, 60);
    let stack = clean_stack(&crash.frames);
    let named = if crash.message.is_empty() || !message_safe(&crash.name, crash.cause) {
        crash.name.clone()
    } else {
        format!("{}: {}", crash.name, crash.message)
    };
    json!({
        "kind": kind(&place, &crash.name, &stack),
        "source": "crash",
        "where": place,
        "message": clean_message(&named),
        "stack": stack,
        "version": our_name(version, 40),
        "platform": PLATFORM,
        // The screen it showed isn't known after a crash.
        "screen": "/other",
        "at": crash.at,
        "uptime": crash.uptime.max(0),
    })
}

/// Whether a report the server answered with `status` is done with: taken, or refused for good.
/// Too many at once, a server's error or no answer: not now.
#[must_use]
pub fn went(status: Option<u16>) -> bool {
    status.is_some_and(|s| (200..300).contains(&s) || ((400..500).contains(&s) && s != 429))
}

/// Handles an [`Event`]: builds the report, and sends it when asked to (never in local mode).
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let Event::Report {
        now,
        local,
        version,
        crash,
        send,
    } = event;
    let report = build(&crash, &version);
    let api = Api::new(host.bridge());
    host.run_task(now, fx, move |_| async move {
        let sent = if send && !local {
            let status = api
                .post_anonymous(None, "/problem-reports", &json!({ "reports": [report] }))
                .await;
            Some(went(status))
        } else {
            None
        };
        vec![Effect::Sync(SyncOp::Done {
            call: Call::Report { report, sent },
            error: None,
        })]
    });
}
