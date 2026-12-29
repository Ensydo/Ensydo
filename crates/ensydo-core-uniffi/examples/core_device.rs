//! A phone without its screen: the binding the native apps ship (`Core`, `SqliteStore`) as a
//! program of its own, for the test of the real clients on one server (`apps/web/e2e-real-clients`,
//! xPVCgqqw). It does what the native shell does on the device (its store, its files, the heavy
//! work); the network, the clock and the taps come from the test, over stdin and stdout, so the
//! test can cut a connection, and kill the program as a phone kills an app.
//!
//! `core_device <dir>`: the device's directory (`key`: the storage key as stored, base64, from
//! the test; `store.db`; `files/`). A message either way is one line of JSON with `len`, then `len`
//! bytes.
//!
//! In: `{do: "event", event}`, `{do: "answer", id, answer}` (the bytes are what its markers point
//! into), `{do: "downloaded", id, file, status}` (the bytes are the file), `{do: "file", name}`
//! (a file the user picked), `{do: "read", ask, name}`, `{do: "records", ask}`,
//! `{do: "meta", ask, name}`, `{do: "screen", ask, key}`.
//! Out: `{out: "request", id, effect}` (a request for the network; the bytes are its body),
//! `{out: "note", effect}`, `{out: "reply", ask, value}` (or the bytes of the file read),
//! `{out: "idle"}` when everything on the device is answered.

#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "this is the shell: it does the core's IO"
)]
#![expect(
    clippy::indexing_slicing,
    reason = "a test's program: a panic fails it"
)]

use std::collections::VecDeque;
use std::error::Error;
use std::fs;
use std::io::{BufRead as _, Read as _, Write as _};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, channel};

use ensydo_core_uniffi::{Core, Message, SqliteStore, compute};
use serde_json::{Value, json};

type Res<T> = Result<T, Box<dyn Error>>;

/// A message from the test: its JSON and its bytes.
type Frame = (Value, Vec<u8>);

/// A request of the core's still to be answered on the device; its markers point into the bytes.
struct Open {
    id: u32,
    effect: Value,
    bytes: Arc<Vec<u8>>,
}

struct Device {
    core: Core,
    store: SqliteStore,
    files: PathBuf,
    open: VecDeque<Open>,
}

fn random32() -> Res<Vec<u8>> {
    let mut seed = vec![0; 32];
    fs::File::open("/dev/urandom")?.read_exact(&mut seed)?;
    Ok(seed)
}

/// Writes one message; the test reads it as one line and `bytes`.
fn send(mut message: Value, bytes: &[u8]) -> Res<()> {
    message["len"] = json!(bytes.len());
    let mut out = std::io::stdout().lock();
    writeln!(out, "{message}")?;
    out.write_all(bytes)?;
    Ok(out.flush()?)
}

/// The bytes a marker (`{"$bytes": [offset, length]}`) points to.
fn marked(marker: &Value, bytes: &[u8]) -> Res<Vec<u8>> {
    let Some(at) = marker.get("$bytes") else {
        return Ok(Vec::new());
    };
    let (from, len): (usize, usize) = serde_json::from_value(at.clone())?;
    let part = bytes.get(from..from + len).ok_or("a marker outside")?;
    Ok(part.to_vec())
}

fn text<'a>(v: &'a Value, name: &str) -> Res<&'a str> {
    Ok(v[name].as_str().ok_or_else(|| format!("no {name}: {v}"))?)
}

fn done() -> (Value, Vec<u8>) {
    (json!({"answer": "done"}), Vec::new())
}

impl Device {
    /// What the core asks for next: the network's to the test, the device's own kept to answer.
    fn take(&mut self, m: Message) -> Res<()> {
        let bytes = Arc::new(m.bytes);
        let requests: Vec<Value> = serde_json::from_str(&m.json)?;
        for r in requests {
            let effect = r["effect"].clone();
            let Some(id) = r["id"].as_u64() else {
                send(json!({"out": "note", "effect": effect}), &[])?;
                continue;
            };
            let id = u32::try_from(id)?;
            let open = Open {
                id,
                effect,
                bytes: Arc::clone(&bytes),
            };
            self.open.push_back(open);
        }
        Ok(())
    }

    /// Answers one of the device's requests, or hands it to the test.
    fn work(&mut self, r: &Open) -> Res<()> {
        let kind = text(&r.effect, "effect")?;
        if kind == "storage" {
            let stored = self
                .store
                .carry_out(&r.effect.to_string(), r.bytes.to_vec())?;
            let next = self.core.resolve_stored(r.id, &stored)?;
            return self.take(next);
        }
        let (answer, bytes) = match (kind, r.effect["op"].as_str().unwrap_or_default()) {
            ("compute", _) => {
                let a = compute(&r.effect.to_string(), r.bytes.to_vec())?;
                let next = self.core.resolve(r.id, &a.json, a.bytes)?;
                return self.take(next);
            }
            ("sync", _) => done(),
            ("server", _) | ("transfer", "download") => {
                let body = marked(&r.effect["body"], &r.bytes)?;
                let mut effect = r.effect.clone();
                if let Some(e) = effect.as_object_mut() {
                    e.remove("body");
                }
                return send(
                    json!({"out": "request", "id": r.id, "effect": effect}),
                    &body,
                );
            }
            ("transfer", "upload") => match fs::read(self.files.join(text(&r.effect, "file")?)) {
                Ok(body) => {
                    let out = json!({"out": "request", "id": r.id, "effect": r.effect});
                    return send(out, &body);
                }
                Err(e) => (
                    json!({"answer": "fileFailed", "message": e.to_string()}),
                    Vec::new(),
                ),
            },
            ("transfer", op) => match self.on_disk(op, r) {
                Ok(answer) => answer,
                Err(e) => (
                    json!({"answer": "failed", "message": e.to_string()}),
                    Vec::new(),
                ),
            },
            _ => return Err(format!("a request this device can't answer: {}", r.effect).into()),
        };
        let next = self.core.resolve(r.id, &answer.to_string(), bytes)?;
        self.take(next)
    }

    /// A transfer that stays on the device.
    fn on_disk(&self, op: &str, r: &Open) -> Res<(Value, Vec<u8>)> {
        let at = |name: &str| Ok::<_, Box<dyn Error>>(self.files.join(text(&r.effect, name)?));
        match op {
            "read" => {
                let data = fs::read(at("file")?)?;
                let number = |n: &str| r.effect[n].as_u64().ok_or("no number");
                let from = usize::try_from(number("offset")?)?.min(data.len());
                let to = (from + usize::try_from(number("len")?)?).min(data.len());
                let part = data[from..to].to_vec();
                let answer = json!({"answer": "chunk", "bytes": {"$bytes": [0, part.len()]}});
                return Ok((answer, part));
            }
            "append" => fs::File::options()
                .create(true)
                .append(true)
                .open(at("file")?)?
                .write_all(&marked(&r.effect["bytes"], &r.bytes)?)?,
            "discard" => match fs::remove_file(at("file")?) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            },
            "keep" => {
                let kept = self.files.join(format!("{}.kept", text(&r.effect, "id")?));
                // A cache: nothing kept is fine.
                drop(fs::rename(at("file")?, kept));
            }
            "store" => fs::rename(at("file")?, at("to")?)?,
            "copy" => {
                fs::copy(at("file")?, at("to")?)?;
            }
            _ => return Err(format!("an unknown transfer: {op}").into()),
        }
        Ok(done())
    }

    fn told(&mut self, (m, bytes): Frame) -> Res<()> {
        let reply = |value: Value| {
            send(
                json!({"out": "reply", "ask": m["ask"], "value": value}),
                &[],
            )
        };
        match text(&m, "do")? {
            "event" => {
                let next = self.core.update(&m["event"].to_string(), bytes)?;
                self.take(next)
            }
            "answer" => {
                let id = u32::try_from(m["id"].as_u64().ok_or("no id")?)?;
                let next = self.core.resolve(id, &m["answer"].to_string(), bytes)?;
                self.take(next)
            }
            "downloaded" => {
                let id = u32::try_from(m["id"].as_u64().ok_or("no id")?)?;
                let answer = match fs::write(self.files.join(text(&m, "file")?), bytes) {
                    Ok(()) => json!({"answer": "response", "status": m["status"],
                        "body": {"$bytes": [0, 0]}}),
                    Err(e) => json!({"answer": "fileFailed", "message": e.to_string()}),
                };
                let next = self.core.resolve(id, &answer.to_string(), Vec::new())?;
                self.take(next)
            }
            "file" => Ok(fs::write(self.files.join(text(&m, "name")?), bytes)?),
            "read" => {
                let data = fs::read(self.files.join(text(&m, "name")?))?;
                send(json!({"out": "reply", "ask": m["ask"]}), &data)
            }
            "records" => {
                let all = json!({"effect": "storage", "op": "all"}).to_string();
                let answer = self.store.answer(&all, Vec::new())?;
                reply(serde_json::from_str(&answer.json)?)
            }
            "meta" => {
                let get = json!({"effect": "storage", "op": "getMeta", "key": m["name"]});
                let answer = self.store.answer(&get.to_string(), Vec::new())?;
                reply(serde_json::from_str(&answer.json)?)
            }
            "screen" => {
                let screen = self.core.screen(&m["key"].to_string())?;
                reply(screen.map_or(Ok(Value::Null), |s| serde_json::from_str(&s))?)
            }
            other => Err(format!("unknown: {other}").into()),
        }
    }

    /// Runs until the test closes stdin. What it's told comes in between two of the core's
    /// requests, as taps do on a phone.
    fn run(&mut self, told: &Receiver<Frame>) -> Res<()> {
        // How many it was told: an "idle" on its way while the test tells more isn't for that.
        let mut heard = 0u64;
        loop {
            while let Ok(frame) = told.try_recv() {
                heard += 1;
                self.told(frame)?;
            }
            if let Some(r) = self.open.pop_front() {
                self.work(&r)?;
                continue;
            }
            send(json!({"out": "idle", "heard": heard}), &[])?;
            match told.recv() {
                Ok(frame) => {
                    heard += 1;
                    self.told(frame)?;
                }
                Err(_) => return Ok(()),
            }
        }
    }
}

fn main() -> Res<()> {
    let dir = PathBuf::from(std::env::args().nth(1).ok_or("core_device <dir>")?);
    let files = dir.join("files");
    fs::create_dir_all(&files)?;
    let key = fs::read_to_string(dir.join("key"))?;
    let db = dir.join("store.db");
    let mut device = Device {
        core: Core::with_seed(random32()?)?,
        store: SqliteStore::open(
            db.to_str().ok_or("the path isn't UTF-8")?,
            &key,
            random32()?,
        )?,
        files,
        open: VecDeque::new(),
    };

    let (tell, told) = channel::<Frame>();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin().lock();
        loop {
            let mut line = String::new();
            if !matches!(stdin.read_line(&mut line), Ok(n) if n > 0) {
                return;
            }
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                return;
            };
            let len = message["len"].as_u64().unwrap_or(0);
            let mut bytes = vec![0; usize::try_from(len).unwrap_or(0)];
            if stdin.read_exact(&mut bytes).is_err() || tell.send((message, bytes)).is_err() {
                return;
            }
        }
    });
    device.run(&told)
}
