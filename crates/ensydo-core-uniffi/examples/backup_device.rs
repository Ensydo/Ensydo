//! A new device without a server, as the native apps are one, that starts from a backup: the real
//! core on the real SQLite store. `apps/web`'s `backup-roundtrip.property.test.ts` runs it on the
//! web's backups of random accounts and compares what it holds and the backup it writes itself
//! (zrVb0iBW).
//!
//! `backup_device <dir>`: the unzipped backup in `<dir>/in` (`m.json`, `r.msgpack`, its files as
//! `<space>.<id>.<item>`) and `<dir>/start.json` (`{recoveryKey, storageKey, userId, now, seed}`)
//! in; `<dir>/records.json` (every record it holds, opened), `<dir>/restored.json` (what the
//! restore said) and its own backup in `<dir>/out`, named the same way, out.

#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "this is the shell: it does the core's IO"
)]
#![expect(
    clippy::indexing_slicing,
    reason = "a test's program: a panic fails it"
)]

use std::error::Error;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use ensydo_core::features::account::{AccountOp, Outcome};
use ensydo_core::features::files::{FilesOp, Outcome as FilesOutcome};
use ensydo_core::{Answer, Bytes, Core, Effect, Input, Request, Secrets, TransferOp};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_store_sqlite::SqliteStore;
use serde_json::{Value, json};
use zeroize::Zeroizing;

type Res<T> = Result<T, Box<dyn Error>>;

/// The shell: a core, its store and its directory of files.
struct Device {
    core: Core,
    store: SqliteStore,
    files: PathBuf,
    now: i64,
    /// How the last event's flow ended.
    account: Option<Outcome>,
    file: Option<FilesOutcome>,
}

impl Device {
    /// Sends `event` and answers everything it leads to.
    fn send(&mut self, mut event: Value) -> Res<()> {
        event["now"] = json!(self.now);
        self.account = None;
        self.file = None;
        let mut open = Vec::new();
        self.step(Input::Event(serde_json::from_value(event)?), &mut open)?;
        while let Some(r) = open.pop() {
            let answer = match r.effect {
                Effect::Storage(op) => self.store.answer(op),
                Effect::Compute(op) => ensydo_core::compute(op),
                Effect::Transfer(op) => self.transfer(op)?,
                other => return Err(format!("no server here: {other:?}").into()),
            };
            let id = r.id.ok_or("a request without an id")?;
            let now = self.now;
            self.step(Input::AnswerAt { id, now, answer }, &mut open)?;
        }
        Ok(())
    }

    fn step(&mut self, input: Input, open: &mut Vec<Request>) -> Res<()> {
        for r in self.core.step(input).output? {
            match r.effect {
                Effect::Account(AccountOp::Done { result, .. }) => self.account = Some(result),
                Effect::Files(FilesOp::Done { result, .. }) => self.file = Some(result),
                _ if r.id.is_some() => open.push(r),
                _ => {}
            }
        }
        Ok(())
    }

    /// The account flow `event` starts, and how it ended.
    fn ask(&mut self, mut event: Value) -> Res<Outcome> {
        event["feature"] = json!("account");
        let name = event["event"].to_string();
        self.send(event)?;
        match self.account.take() {
            Some(Outcome::Failed(failure)) => Err(format!("{name}: {failure:?}").into()),
            Some(o) => Ok(o),
            None => Err(format!("{name}: no end").into()),
        }
    }

    fn ask_files(&mut self, mut event: Value) -> Res<FilesOutcome> {
        event["feature"] = json!("files");
        self.send(event)?;
        self.file.take().ok_or_else(|| "no end".into())
    }

    fn transfer(&self, op: TransferOp) -> Res<Answer> {
        let at = |file: &str| self.files.join(file);
        Ok(match op {
            TransferOp::Read { file, offset, len } => {
                let Ok(data) = fs::read(at(&file)) else {
                    return Ok(Answer::Failed {
                        message: "no such file".into(),
                    });
                };
                let from = usize::try_from(offset)?.min(data.len());
                let to = (from + usize::try_from(len)?).min(data.len());
                Answer::Chunk {
                    bytes: Bytes(data.get(from..to).unwrap_or_default().to_vec()),
                }
            }
            TransferOp::Append { file, bytes } => {
                let mut f = fs::File::options()
                    .create(true)
                    .append(true)
                    .open(at(&file))?;
                f.write_all(&bytes.0)?;
                Answer::Done
            }
            TransferOp::Discard { file } => {
                if at(&file).exists() {
                    fs::remove_file(at(&file))?;
                }
                Answer::Done
            }
            TransferOp::Store { file, to } => {
                fs::rename(at(&file), at(&to))?;
                Answer::Done
            }
            other => return Err(format!("no server here: {other:?}").into()),
        })
    }
}

fn main() -> Res<()> {
    let dir = PathBuf::from(std::env::args().nth(1).ok_or("backup_device <dir>")?);
    let start: Value = serde_json::from_slice(&fs::read(dir.join("start.json"))?)?;
    let text = |name: &str| start[name].as_str().ok_or_else(|| format!("no {name}"));
    let seed: [u8; 32] = serde_json::from_value(start["seed"].clone())?;
    let user = text("userId")?;

    let files = dir.join("files");
    fs::create_dir_all(&files)?;
    let (from, out) = (dir.join("in"), dir.join("out"));
    fs::create_dir_all(&out)?;
    for name in ["m.json", "r.msgpack"] {
        fs::copy(from.join(name), files.join(name))?;
    }
    let db = dir.join("db.sqlite");
    let store = SqliteStore::open(
        db.to_str().ok_or("the path isn't UTF-8")?,
        LocalKey::from_stored(text("storageKey")?)?,
        &Zeroizing::new(seed),
    )?;
    let mut device = Device {
        core: Core::with_secrets(Secrets {
            // (Of its own: the store's nonces come from the other.)
            seed: Zeroizing::new(seed.map(|b| b ^ 0x5a)),
            master_key: None,
        }),
        store,
        files,
        now: start["now"].as_i64().ok_or("no now")?,
        account: None,
        file: None,
    };

    let backup = |event: &str| {
        json!({"event": event, "userId": user, "manifest": "m.json", "records": "r.msgpack",
            "recoveryKey": start["recoveryKey"]})
    };
    device.ask(backup("openBackup"))?;
    device.send(json!({"feature": "sync", "event": "open", "userId": user}))?;
    let restored = device.ask(backup("restoreBackup"))?;
    let Outcome::Restored { spaces, items, .. } = &restored else {
        return Err(format!("not restored: {restored:?}").into());
    };
    restore_files(&mut device, &from, &json!(spaces), &json!(items))?;
    fs::write(dir.join("restored.json"), serde_json::to_vec(&restored)?)?;
    let Answer::Records { records } = device.store.answer(ensydo_core::StorageOp::All) else {
        return Err("the store can't be read".into());
    };
    fs::write(dir.join("records.json"), serde_json::to_vec(&records)?)?;

    device
        .ask(json!({"event": "writeBackup", "local": true, "manifest": "m2", "records": "r2"}))?;
    fs::rename(device.files.join("m2"), out.join("m.json"))?;
    fs::rename(device.files.join("r2"), out.join("r.msgpack"))?;
    match device.ask_files(json!({"event": "backupFiles", "transfer": "b"}))? {
        FilesOutcome::BackupFiles { files, missing: 0 } => {
            for f in files {
                let name = format!("{}.{}.{}", f.space, f.id, f.item);
                fs::copy(device.files.join(&f.file), out.join(name))?;
            }
        }
        other => return Err(format!("the backup's files: {other:?}").into()),
    }
    Ok(())
}

/// Each file of the backup, as the shell unzips them one after the other.
fn restore_files(device: &mut Device, from: &Path, spaces: &Value, items: &Value) -> Res<()> {
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name().into_string().map_err(|_| "a file name")?;
        let [space, id, item] = name.split('.').collect::<Vec<_>>()[..] else {
            continue;
        };
        fs::copy(entry.path(), device.files.join("r.sealed"))?;
        let done = device.ask_files(json!({"event": "restoreBackupFile", "transfer": "r",
            "space": space, "id": id, "item": item, "spaces": spaces, "items": items}))?;
        if !matches!(done, FilesOutcome::BackupFileRestored { .. }) {
            return Err(format!("{name}: {done:?}").into());
        }
    }
    Ok(())
}
