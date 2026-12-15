#![forbid(unsafe_code)]
//! The core's native binding: [`Core`] as a UniFFI object over `ensydo_core::Core`. Events and
//! answers come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`,
//! the boundary encoding of `crates/docs/core-pattern.md`), the same face as `ensydo-core-wasm`.
//! [`SqliteStore`] is the native storage shell (`ensydo-store-sqlite`): it carries out the core's
//! storage requests on SQLite, so a native shell's driver loop hands them over as they came.
//! Driven by a Kotlin JVM test in `kotlin/`.

use std::sync::Mutex;
use std::sync::mpsc;

use ensydo_kernel::local_crypto::LocalKey;
use ensydo_types::parts::{from_parts, to_parts};
use zeroize::Zeroizing;

mod storage_key;
pub use storage_key::{KeyError, new_storage_key};

uniffi::setup_scaffolding!();

/// A refused call, as a Kotlin exception with a subclass per case, so a shell can follow the
/// driver contract (crates/docs/core-pattern.md) without reading messages.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    /// The input isn't an event or an answer. The request stays open: answer it again with
    /// `failed`.
    #[error("{reason}")]
    Decode {
        /// What was wrong.
        reason: String,
    },
    /// The output couldn't be written (never in practice).
    #[error("{reason}")]
    Encode {
        /// What was wrong.
        reason: String,
    },
    /// No open request has this id: answered twice, or never asked. Log it, read the view.
    #[error("no open request {id}")]
    UnknownRequest {
        /// The id.
        id: u32,
    },
    /// The answer didn't fit the request; its flow ended. Log it, read the view.
    #[error("request {id} got the wrong kind of answer")]
    WrongAnswer {
        /// The id.
        id: u32,
    },
    /// A call panicked earlier and left the core unusable.
    #[error("the core is poisoned")]
    Poisoned,
}

impl From<ensydo_core::CoreError> for CoreError {
    fn from(e: ensydo_core::CoreError) -> Self {
        match e {
            ensydo_core::CoreError::UnknownRequest { id } => Self::UnknownRequest { id },
            ensydo_core::CoreError::WrongAnswer { id } => Self::WrongAnswer { id },
        }
    }
}

fn decode(e: &impl std::fmt::Display) -> CoreError {
    CoreError::Decode {
        reason: e.to_string(),
    }
}

fn encode(e: &impl std::fmt::Display) -> CoreError {
    CoreError::Encode {
        reason: e.to_string(),
    }
}

/// What a call hands back: JSON, and the bytes its `{"$bytes":[offset,length]}` markers point into.
#[derive(uniffi::Record)]
pub struct Message {
    /// The JSON.
    pub json: String,
    /// The byte buffer the JSON's markers point into.
    pub bytes: Vec<u8>,
}

impl From<(String, Vec<u8>)> for Message {
    fn from((json, bytes): (String, Vec<u8>)) -> Self {
        Self { json, bytes }
    }
}

/// A call into the core, run on its thread.
type Job = Box<dyn FnOnce(&mut ensydo_core::Core) + Send>;

/// The core, as a Kotlin class. UniFFI objects are shared across threads (`Send + Sync`), but the
/// core isn't `Send`: the sync engine it hosts keeps `Rc`s and futures that aren't
/// (`crates/docs/core-pattern.md`, "Hosting the sync engine"). So the core lives on a thread of
/// its own and every call is sent there and waited for; only JSON and bytes cross. The lock keeps
/// one call at a time (the driver contract's rule 4). The thread ends with the object.
#[derive(uniffi::Object)]
pub struct Core(Mutex<mpsc::Sender<Job>>);

impl Core {
    /// The core `make` makes, on a thread of its own.
    fn on_thread(make: impl FnOnce() -> ensydo_core::Core + Send + 'static) -> Self {
        let (jobs, inbox) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            let mut core = make();
            for job in inbox {
                job(&mut core);
            }
        });
        Self(Mutex::new(jobs))
    }

    /// Runs `f` on the core's thread and waits for what it returns. A core whose thread is gone
    /// (a call panicked) is poisoned.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut ensydo_core::Core) -> T + Send + 'static,
    ) -> Result<T, CoreError> {
        let jobs = self.0.lock().map_err(|_| CoreError::Poisoned)?;
        let (done, result) = mpsc::sync_channel(1);
        let job: Job = Box::new(move |core| {
            // The caller waits for it; if it's gone, there's no one to tell.
            let _sent = done.send(f(core));
        });
        jobs.send(job).map_err(|_| CoreError::Poisoned)?;
        result.recv().map_err(|_| CoreError::Poisoned)
    }
}

#[uniffi::export]
impl Core {
    /// A core with nothing open, on a thread of its own.
    #[uniffi::constructor]
    #[expect(clippy::new_without_default, reason = "a Kotlin class has no Default")]
    #[must_use]
    pub fn new() -> Self {
        Self::on_thread(ensydo_core::Core::new)
    }

    /// A core with a random seed (32 fresh bytes from the platform's secure random source, for
    /// this core only and never stored): what the sync engine and the account flows need. The
    /// master key comes from an account flow (signing in, unlocking), never from the shell.
    ///
    /// # Errors
    /// `Decode` when the seed isn't 32 bytes.
    #[uniffi::constructor]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn with_seed(seed: Vec<u8>) -> Result<Self, CoreError> {
        let seed: [u8; 32] = seed.as_slice().try_into().map_err(|_| CoreError::Decode {
            reason: "the seed must be 32 bytes".to_owned(),
        })?;
        let secrets = ensydo_core::Secrets {
            seed: Zeroizing::new(seed),
            master_key: None,
        };
        Ok(Self::on_thread(move || {
            ensydo_core::Core::with_secrets(secrets)
        }))
    }

    /// An event in (JSON and bytes), the requests out.
    ///
    /// # Errors
    /// When the input isn't an event.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn update(&self, json: &str, bytes: Vec<u8>) -> Result<Message, CoreError> {
        let event = from_parts(json, &bytes).map_err(|e| decode(&e))?;
        let requests = self.call(move |core| core.update(event))?;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// Answers request `id`; the requests that follow.
    ///
    /// # Errors
    /// When the input isn't an answer, or the request isn't open.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn resolve(&self, id: u32, json: &str, bytes: Vec<u8>) -> Result<Message, CoreError> {
        let answer = from_parts(json, &bytes).map_err(|e| decode(&e))?;
        let requests = self.call(move |core| core.resolve(id, answer))??;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// The view as JSON (a view carries no bytes).
    ///
    /// # Errors
    /// When the core is poisoned.
    pub fn view(&self) -> Result<String, CoreError> {
        let view = self.call(|core| core.view())?;
        Ok(to_parts(&view).map_err(|e| encode(&e))?.0)
    }

    /// A shown screen's model as JSON (`{"screen":"today",…}`), for a key as JSON
    /// (`{"screen":"list","id":"…"}`); `None` for a screen not shown
    /// (`ensydo_core::screens`). Read it after an `effect: screens` names it.
    ///
    /// # Errors
    /// When the key isn't one, or the core is poisoned.
    pub fn screen(&self, key: &str) -> Result<Option<String>, CoreError> {
        let key: ensydo_core::screens::ScreenKey =
            serde_json::from_str(key).map_err(|e| decode(&e))?;
        let screen = self.call(move |core| core.screen(&key).cloned())?;
        screen
            .map(|s| serde_json::to_string(&s).map_err(|e| encode(&e)))
            .transpose()
    }

    /// Quick add's preview as JSON, for what's typed as JSON (`{"text":…,"ignored":[],"now":…,
    /// "note":false}`; `ensydo_core::screens::quick_add`). Keystroke rate: no storage, no
    /// requests.
    ///
    /// # Errors
    /// When the input isn't one, or the core is poisoned.
    pub fn quick_add(&self, input: &str) -> Result<String, CoreError> {
        let input: ensydo_core::screens::quick_add::QuickAddInput =
            serde_json::from_str(input).map_err(|e| decode(&e))?;
        let preview = self.call(move |core| core.quick_add(&input))?;
        serde_json::to_string(&preview).map_err(|e| encode(&e))
    }
}

/// A refused call of [`SqliteStore`], as a Kotlin exception with a subclass per case.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum StoreError {
    /// SQLite couldn't open or set up the file.
    #[error("{reason}")]
    Open {
        /// What was wrong.
        reason: String,
    },
    /// The input isn't a storage request. Answer the core's request with `failed`.
    #[error("{reason}")]
    Decode {
        /// What was wrong.
        reason: String,
    },
    /// The answer couldn't be written (never in practice).
    #[error("{reason}")]
    Encode {
        /// What was wrong.
        reason: String,
    },
    /// A call panicked earlier and left the store unusable.
    #[error("the store is poisoned")]
    Poisoned,
}

/// The native storage shell as a Kotlin class: local records in a SQLite file, sealed with the
/// device's storage key (`ensydo-store-sqlite`). Not wired into the Android app yet: only a
/// developer build reaches it. One call at a time (a lock); each is one transaction.
#[derive(uniffi::Object)]
pub struct SqliteStore(Mutex<ensydo_store_sqlite::SqliteStore>);

#[uniffi::export]
impl SqliteStore {
    /// Opens (or makes) the store in the file at `path`, sealed with `key` (the storage key as
    /// stored, base64: from the Keystore, never from the file). `seed`: 32 fresh bytes from
    /// `SecureRandom` at every open, for the nonces; never stored or used twice.
    ///
    /// # Errors
    /// `key` isn't a storage key, `seed` isn't 32 bytes, or SQLite can't open or set up the
    /// file.
    #[uniffi::constructor]
    pub fn open(path: &str, key: &str, seed: Vec<u8>) -> Result<Self, StoreError> {
        let open = |reason: String| StoreError::Open { reason };
        let key = LocalKey::from_stored(key).map_err(|e| open(e.to_string()))?;
        let seed = Zeroizing::new(seed);
        let seed = Zeroizing::new(
            <[u8; 32]>::try_from(seed.as_slice())
                .map_err(|_| open("the seed isn't 32 bytes".to_owned()))?,
        );
        let store =
            ensydo_store_sqlite::SqliteStore::open(path, key, &seed).map_err(|e| open(e.0))?;
        Ok(Self(Mutex::new(store)))
    }

    /// Carries out a storage request of the core's: its effect as the core sent it (JSON and
    /// bytes, `{"effect":"storage","op":…}`), its answer out, ready for `Core.resolve` under the
    /// request's id. A failure of the store is the answer `failed`, not an exception.
    ///
    /// # Errors
    /// When the input isn't a storage request (another effect is refused, so a server's or the
    /// sync loop's request never reaches the store).
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn answer(&self, json: &str, bytes: Vec<u8>) -> Result<Message, StoreError> {
        let op = storage_op(json, &bytes)?;
        let answer = self.0.lock().map_err(|_| StoreError::Poisoned)?.answer(op);
        Ok(to_parts(&answer)
            .map_err(|e| StoreError::Encode {
                reason: e.to_string(),
            })?
            .into())
    }
}

/// The storage op of an effect as the core sent it; any other effect is refused.
fn storage_op(json: &str, bytes: &[u8]) -> Result<ensydo_core::StorageOp, StoreError> {
    match from_parts(json, bytes) {
        Ok(ensydo_core::Effect::Storage(op)) => Ok(op),
        Ok(_) => Err(StoreError::Decode {
            reason: "not a storage request".to_owned(),
        }),
        Err(e) => Err(StoreError::Decode {
            reason: e.to_string(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use ensydo_core::StorageOp;

    use super::{StoreError, storage_op};

    #[test]
    fn reads_storage_ops_from_the_effect_as_sent() {
        let clear = storage_op(r#"{"effect":"storage","op":"clear"}"#, &[]).unwrap();
        assert_eq!(clear, StorageOp::Clear);
        let put = r#"{"effect":"storage","op":"putIfUnchanged","rows":[{"baseRev":0,"baseSeq":0,
            "record":{"id":"a","spaceId":"s","keyId":"k","payload":null,"seq":0,"dirty":false,
            "rev":1,"synced":null,"pending":{"space_id":"s","id":"a","key_id":"k","seq":2,
            "ciphertext":{"$bytes":[1,2]}}}}]}"#;
        let Ok(StorageOp::PutIfUnchanged { rows }) = storage_op(put, &[9, 7, 8]) else {
            panic!("not a put")
        };
        assert_eq!(rows[0].record.pending.as_ref().unwrap().ciphertext, [7, 8]);
    }

    #[test]
    fn refuses_other_effects() {
        for json in [
            r#"{"effect":"sync","op":"pushSoon"}"#,
            r#"{"effect":"server","op":"forget","request":{}}"#,
            r#"{"op":"clear"}"#,
        ] {
            assert!(
                matches!(storage_op(json, &[]), Err(StoreError::Decode { .. })),
                "{json}"
            );
        }
    }
}
