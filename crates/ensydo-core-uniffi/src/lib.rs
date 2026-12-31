#![forbid(unsafe_code)]
//! The core's native binding: [`Core`] as a UniFFI object over `ensydo_core::Core`. Events and
//! answers come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`,
//! the boundary encoding of `crates/docs/core-pattern.md`), the same face as `ensydo-core-wasm`.
//! [`SqliteStore`] is the native storage shell (`ensydo-store-sqlite`): it carries out the core's
//! storage requests on SQLite, so a native shell's driver loop hands them over as they came.
//! [`markdown_parse`] and [`markdown_serialize`] are the native notes editor's Markdown.
//! Driven by a Kotlin JVM test in `kotlin/`.

use std::collections::BTreeMap;
use std::sync::mpsc;
use std::sync::{Arc, Mutex, RwLock};

use ensydo_kernel::local_crypto::LocalKey;
use ensydo_types::parts::{from_parts, to_parts};
use zeroize::Zeroizing;

mod ago;
mod faults;
mod fuzzy;
mod markdown;
pub mod meaning;
mod moved_in;
mod recovery_key;
mod storage_key;
mod tag_rename;
mod takeout;
mod way_back;
pub use ago::how_long_ago;
pub use faults::{Fault, last_fault, watch_faults};
pub use markdown::{
    MarkdownError, markdown_copy, markdown_copy_html, markdown_edit, markdown_open, markdown_parse,
    markdown_rows, markdown_serialize,
};
pub use meaning::{Meaning, MeaningError, MeaningState, ModelDownload, Round};
pub use moved_in::{MoveIn, MovedRows, OldKeys, OldStorageKey, old_storage_key};
pub use recovery_key::same_recovery_key;
pub use storage_key::{KeyError, new_storage_key};
pub use takeout::{
    ZipFileEntry, ZipPlace, is_keep_note, zip_data_place, zip_files, zip_head_place,
    zip_list_place, zip_tail,
};
pub use way_back::{
    CameBack, WayBackOwner, come_back_with_login, come_back_with_recovery_key, way_back_owner,
};

uniffi::setup_scaffolding!();

// A panic must unwind across the boundary to Kotlin, where it becomes an exception
// (panic_boundary.rs); with `panic = "abort"`, the workspace's release profile (for the WASM's
// size), it would end the app. crates/dev/core-android.sh builds with the release profile
// unwinding, apps/ios/scripts/core.sh the iOS one; any other build for a phone must too.
#[cfg(all(any(target_os = "android", target_os = "ios"), panic = "abort"))]
compile_error!(
    "a phone's core must unwind on a panic (CARGO_PROFILE_RELEASE_PANIC=unwind, as crates/dev/core-android.sh and apps/ios/scripts/core.sh set): with panic = \"abort\" a bug in the core ends the app instead of throwing"
);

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
    /// No open request has this id: answered twice, or never asked. Log it.
    #[error("no open request {id}")]
    UnknownRequest {
        /// The id.
        id: u32,
    },
    /// The answer didn't fit the request; its flow ended. Log it.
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
/// one call at a time (the driver contract's rule 4): calls queue on the thread, in the order
/// they came; no lock is held while one runs. The thread ends with the object. So nothing heavy
/// may run on it: the account flows' Argon2id is the effect `compute`, which the shell runs on a
/// background dispatcher with the free function [`compute`].
///
/// What the app reads at frame rate doesn't go through that queue: the shown screens' models and
/// quick add's source are published, as immutable snapshots, at the end of every step that
/// changed them, and [`Core::screen`] and [`Core::quick_add`] read those on the caller's thread.
/// A long step (a big sync page being applied) never holds them up.
#[derive(uniffi::Object)]
pub struct Core {
    jobs: Mutex<mpsc::Sender<Job>>,
    published: Arc<RwLock<Published>>,
}

/// What [`Core`] publishes for reading off the core's thread.
#[derive(Default)]
struct Published {
    /// Each shown screen's model, as JSON.
    screens: BTreeMap<ensydo_core::screens::ScreenKey, Arc<str>>,
    /// What quick add reads.
    quick: Option<ensydo_core::screens::QuickSource>,
    /// The long screens written out whole so far ([`Core::whole_reads`]).
    whole_reads: u64,
}

/// Brings `published` up to the core's screens after a step: the models `requests` name as
/// changed and any shown one not published yet are written again, hidden ones dropped. Runs on the
/// core's thread; the write lock is held only to swap the entries in.
fn publish(
    core: &ensydo_core::Core,
    requests: &[ensydo_core::Request],
    published: &RwLock<Published>,
) {
    let screens = core.screens();
    let changed: Vec<&ensydo_core::screens::ScreenKey> = requests
        .iter()
        .filter_map(|r| match &r.effect {
            ensydo_core::Effect::Screens { changed } => Some(changed),
            _ => None,
        })
        .flatten()
        .collect();
    let (missing, quick) = {
        let Ok(now) = published.read() else { return };
        let missing: Vec<&ensydo_core::screens::ScreenKey> = screens
            .shown()
            .keys()
            .filter(|k| !now.screens.contains_key(*k))
            .collect();
        (missing, screens.quick_source())
    };
    let fresh: Vec<(ensydo_core::screens::ScreenKey, Arc<str>)> = changed
        .into_iter()
        .chain(missing)
        .filter_map(|key| {
            // A long screen's (a list, a view): its head and the window the shell draws.
            let json = screens.shell_json(key)?.ok()?;
            Some((key.clone(), Arc::from(json)))
        })
        .collect();
    let Ok(mut out) = published.write() else {
        return;
    };
    out.screens.retain(|k, _| screens.shown().contains_key(k));
    out.screens.extend(fresh);
    out.quick = Some(quick);
    out.whole_reads = screens.whole_reads();
}

impl Core {
    /// The core `make` makes, on a thread of its own.
    fn on_thread(make: impl FnOnce() -> ensydo_core::Core + Send + 'static) -> Self {
        faults::watch();
        let (jobs, inbox) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            let mut core = make();
            for job in inbox {
                job(&mut core);
            }
        });
        Self {
            jobs: Mutex::new(jobs),
            published: Arc::default(),
        }
    }

    /// Runs `f` on the core's thread and waits for what it returns. A core whose thread is gone
    /// (a call panicked) is poisoned.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut ensydo_core::Core) -> T + Send + 'static,
    ) -> Result<T, CoreError> {
        // The sender is copied out so the lock isn't held while the call runs.
        let jobs = self.jobs.lock().map_err(|_| CoreError::Poisoned)?.clone();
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
        #[cfg(debug_assertions)]
        if json == faults::for_tests::PANIC {
            self.call(|_| faults::for_tests::panic_if_asked(faults::for_tests::PANIC))?;
        }
        let event = from_parts(json, &bytes).map_err(|e| decode(&e))?;
        let published = Arc::clone(&self.published);
        let requests = self.call(move |core| {
            let requests = core.update(event);
            publish(core, &requests, &published);
            requests
        })?;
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
        let published = Arc::clone(&self.published);
        let requests = self.call(move |core| {
            let requests = core.resolve(id, answer);
            if let Ok(requests) = &requests {
                publish(core, requests, &published);
            }
            requests
        })??;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// Answers request `id` with what the store carried out ([`SqliteStore::carry_out`]),
    /// without the answer going through JSON: a read of every record of a large account is
    /// megabytes. The requests that follow.
    ///
    /// # Errors
    /// As [`Core::resolve`]; `Decode` when `answer` was resolved already (the request stays
    /// open: answer it again with `failed`).
    pub fn resolve_stored(&self, id: u32, answer: &Stored) -> Result<Message, CoreError> {
        let answer = answer
            .0
            .lock()
            .map_err(|_| CoreError::Poisoned)?
            .take()
            .ok_or_else(|| CoreError::Decode {
                reason: "this answer was resolved already".to_owned(),
            })?;
        let published = Arc::clone(&self.published);
        let requests = self.call(move |core| {
            let requests = core.resolve(id, answer);
            if let Ok(requests) = &requests {
                publish(core, requests, &published);
            }
            requests
        })??;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// A shown screen's model as JSON (`{"screen":"today",…}`), for a key as JSON
    /// (`{"screen":"list","id":"…"}`); `None` for a screen not shown
    /// (`ensydo_core::screens`). Read it after an `effect: screens` names it. Read from the
    /// published snapshot on the caller's thread: it doesn't wait for a call that is running.
    /// A long screen's (a list, a view) holds its head, `count` and the `items` of the window
    /// the shell draws (`screens` event `window`; `ensydo_core::screens::window`).
    ///
    /// # Errors
    /// When the key isn't one, or the core is poisoned.
    pub fn screen(&self, key: &str) -> Result<Option<String>, CoreError> {
        let key: ensydo_core::screens::ScreenKey =
            serde_json::from_str(key).map_err(|e| decode(&e))?;
        let published = self.published.read().map_err(|_| CoreError::Poisoned)?;
        Ok(published.screens.get(&key).map(ToString::to_string))
    }

    /// How many times a long screen (a list, a view, Upcoming, an area, Today, Notes) was
    /// published whole because the shell gave it no `window` (zQK6zDIE): each grows with the
    /// account; a count that grows names a screen the app should read by windows
    /// (`ensydo_core::screens::Screens::whole_reads`).
    /// Read from the published snapshot on the caller's thread.
    ///
    /// # Errors
    /// When the core is poisoned.
    pub fn whole_reads(&self) -> Result<u64, CoreError> {
        Ok(self
            .published
            .read()
            .map_err(|_| CoreError::Poisoned)?
            .whole_reads)
    }
}

/// The `Core` methods of the screens' readers ([`ensydo_core::screens::readers`]), made from
/// their one declaration: the input as JSON in, the reader's answer as JSON out.
macro_rules! core_readers {
    (
        published { $( $(#[doc = $pdoc:literal])* fn $pname:ident($pin:ty) via $via:ident, $pfailed:literal; )* }
        core { $( $(#[doc = $cdoc:literal])* fn $cname:ident($cin:ty), $cfailed:literal; )* }
        core_maybe { $( $(#[doc = $mdoc:literal])* fn $mname:ident($min:ty), $mfailed:literal; )* }
    ) => {
        #[uniffi::export]
        impl Core {
            $(
                $(#[doc = $pdoc])*
                ///
                /// Worked out on the caller's thread from the published context, without waiting
                /// for a call that is running.
                ///
                /// # Errors
                /// When the input isn't one, or the core is poisoned.
                pub fn $pname(&self, input: &str) -> Result<String, CoreError> {
                    let input: $pin = serde_json::from_str(input).map_err(|e| decode(&e))?;
                    let source = self
                        .published
                        .read()
                        .map_err(|_| CoreError::Poisoned)?
                        .quick
                        .clone();
                    let answer = match source {
                        Some(source) => source.$via(&input),
                        None => self.call(move |core| core.$pname(&input))?,
                    };
                    serde_json::to_string(&answer).map_err(|e| encode(&e))
                }
            )*
            $(
                $(#[doc = $cdoc])*
                ///
                /// A tap's rate; worked out on the core's thread.
                ///
                /// # Errors
                /// When the input isn't one, or the core is poisoned.
                pub fn $cname(&self, input: &str) -> Result<String, CoreError> {
                    let input: $cin = serde_json::from_str(input).map_err(|e| decode(&e))?;
                    let answer = self.call(move |core| core.$cname(input))?;
                    serde_json::to_string(&answer).map_err(|e| encode(&e))
                }
            )*
            $(
                $(#[doc = $mdoc])*
                ///
                /// A tap's rate; worked out on the core's thread.
                ///
                /// # Errors
                /// When the input isn't one, or the core is poisoned.
                pub fn $mname(&self, input: &str) -> Result<Option<String>, CoreError> {
                    let input: $min = serde_json::from_str(input).map_err(|e| decode(&e))?;
                    let answer = self.call(move |core| core.$mname(input))?;
                    answer
                        .map(|a| serde_json::to_string(&a).map_err(|e| encode(&e)))
                        .transpose()
                }
            )*
        }
    };
}

ensydo_core::screen_readers!(core_readers);

/// Runs a computation the core asked for (`{"effect":"compute","op":…}`, JSON and bytes, as the
/// core sent it): its answer out, ready for `Core.resolve` under the request's id. Argon2id takes
/// 0.5-1 s on a phone: call this on a background dispatcher, NEVER on the main thread and never
/// via the [`Core`] object (its one thread would wait, and so would every view call). The shell
/// may run several at once. Nothing here touches the core: no state, no lock.
///
/// # Errors
/// `Decode` when the input isn't a computation (another effect is refused).
#[uniffi::export]
#[expect(
    clippy::needless_pass_by_value,
    reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
)]
pub fn compute(json: &str, bytes: Vec<u8>) -> Result<Message, CoreError> {
    let op: ensydo_core::ComputeOp = from_parts(json, &bytes).map_err(|e| decode(&e))?;
    let answer = ensydo_core::compute(op);
    Ok(to_parts(&answer).map_err(|e| encode(&e))?.into())
}

/// The body of `POST /api/problem-reports` for what went wrong in the move from the older app
/// (`ensydo_core::features::report::Crash` as JSON, with its `moved`): where that fails no core runs
/// that could send it. The one report in it is what the person is shown first.
///
/// # Errors
/// `Decode` when the input isn't one.
#[uniffi::export]
pub fn move_report(crash: &str, version: &str) -> Result<String, CoreError> {
    let crash = serde_json::from_str(crash).map_err(|e| decode(&e))?;
    let report = ensydo_core::features::report::build(&crash, version);
    serde_json::to_string(&serde_json::json!({ "reports": [report] })).map_err(|e| encode(&e))
}

/// Whether a report answered with `status` (none: no answer came) is done with; else it can be
/// sent again.
#[uniffi::export]
#[must_use]
pub fn report_went(status: Option<u16>) -> bool {
    ensydo_core::features::report::went(status)
}

/// The list editor's colour picker as JSON (`{"color":…,"panel":{"none","swatches","custom"}}`),
/// for the colour the shell holds and a pick as JSON (`{"color":"red","change":{"change":"hue",
/// "hue":200}}`; `ensydo_core::screens::colors::picker`). A tap's rate and pure: no core, no
/// state, so any thread may call it.
///
/// # Errors
/// `Decode` when the input isn't one.
#[uniffi::export]
pub fn color_picker(input: &str) -> Result<String, CoreError> {
    let input: ensydo_core::screens::colors::ColorInput =
        serde_json::from_str(input).map_err(|e| decode(&e))?;
    serde_json::to_string(&ensydo_core::screens::colors::picker(input)).map_err(|e| encode(&e))
}

/// The invitation a link the app was opened with holds: where to sign up, with which token.
#[derive(uniffi::Record)]
pub struct JoinLink {
    /// The server's origin.
    pub server: String,
    /// The invitation's token.
    pub token: String,
}

/// The invitation in a link the app was opened with
/// (`ensydo_core::features::account::join_link`); none for any other link. Pure and quick.
#[uniffi::export]
#[must_use]
pub fn join_link(url: &str) -> Option<JoinLink> {
    ensydo_core::features::account::join_link::join_link(url).map(|l| JoinLink {
        server: l.server,
        token: l.token,
    })
}

/// The password reset a link the app was opened with holds: where, with which token, for whom.
#[derive(uniffi::Record)]
pub struct ResetLink {
    /// The server's origin.
    pub server: String,
    /// The reset's token.
    pub token: String,
    /// The account's email address.
    pub email: String,
}

/// The password reset in a link the app was opened with
/// (`ensydo_core::features::account::reset_link`); none for any other link. Pure and quick.
#[uniffi::export]
#[must_use]
pub fn reset_link(url: &str) -> Option<ResetLink> {
    ensydo_core::features::account::reset_link::reset_link(url).map(|l| ResetLink {
        server: l.server,
        token: l.token,
        email: l.email,
    })
}

/// Whether a link the app was opened with is a browser sign-in's redirect back into it
/// (`ensydo_core::features::account::handoff`), for `{"feature":"account","event":"finishHandoff"}`.
/// Pure and quick.
#[uniffi::export]
#[must_use]
pub fn login_redirect(url: &str) -> bool {
    ensydo_core::features::account::handoff::login_redirect(url)
}

/// A link to add a device with (`<server>/link#<id>.<key hash>.<secret>`), for
/// `{"feature":"account","event":"approveLink"}`. The generated class's `toString` shows the
/// secret: never log it (the app keeps it in `LinkAsk`, whose `toString` leaves it out).
#[derive(uniffi::Record)]
pub struct DeviceLink {
    /// The server's origin.
    pub server: String,
    /// The link's id.
    pub id: String,
    /// The hash of the new device's key.
    pub key_hash: String,
    /// The secret to seal with (none from builds before device link v3).
    pub secret: Option<String>,
}

/// The device link in a link the app was opened with
/// (`ensydo_core::features::account::device_link`); none for any other link. Pure and quick.
#[uniffi::export]
#[must_use]
pub fn device_link(url: &str) -> Option<DeviceLink> {
    ensydo_core::features::account::device_link::device_link(url).map(|l| DeviceLink {
        server: l.server,
        id: l.id,
        key_hash: l.key_hash,
        secret: l.secret,
    })
}

/// What a code the unlocked phone scanned or had pasted is to it
/// (`ensydo_core::features::account::device_link::scan`). The generated classes' `toString`
/// shows a link's secret: never log it.
#[derive(uniffi::Enum)]
pub enum ScannedLink {
    /// A device link on this account's server: ask, then `approveLink`.
    Link {
        /// The link.
        link: DeviceLink,
    },
    /// A device link on another server (`host`, without the scheme): not this account's.
    OtherServer {
        /// The link's server, as people read it.
        host: String,
    },
    /// Not a device link.
    NotALink,
}

/// The device link in `text` (a scanned QR code or a pasted link), for this account's server
/// `home` only. Pure and quick.
#[uniffi::export]
#[must_use]
pub fn scan_device_link(text: &str, home: &str) -> ScannedLink {
    use ensydo_core::features::account::device_link::{Scanned, scan};
    match scan(text, home) {
        Scanned::Link(l) => ScannedLink::Link {
            link: DeviceLink {
                server: l.server,
                id: l.id,
                key_hash: l.key_hash,
                secret: l.secret,
            },
        },
        Scanned::OtherServer { host } => ScannedLink::OtherServer { host },
        Scanned::NotALink => ScannedLink::NotALink,
    }
}

/// A QR code's modules, row by row (`size` × `size`, true for dark), without the quiet zone.
#[derive(uniffi::Record)]
pub struct QrCode {
    /// Modules per side.
    pub size: u32,
    /// `size * size` modules, row by row.
    pub modules: Vec<bool>,
}

/// The QR code of `text` (a device link), at error correction level M;
/// none if it doesn't fit in one. Pure; quick for a link.
#[uniffi::export]
#[must_use]
pub fn qr_code(text: &str) -> Option<QrCode> {
    let qr = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).ok()?;
    let size = qr.size();
    let modules = (0..size)
        .flat_map(|y| (0..size).map(move |x| (x, y)))
        .map(|(x, y)| qr.get_module(x, y))
        .collect();
    Some(QrCode {
        size: u32::try_from(size).ok()?,
        modules,
    })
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
/// developer build reaches it. Each call is one transaction.
///
/// Two connections to the file, each behind a lock of its own (`crates/docs/core-pattern.md`,
/// "A big pull without stale screens"): reads go to the reader, writes to the store. So a read
/// (the screens reading what a sync part changed) answered on one thread doesn't wait for a
/// write (the next part of a big pull) running on another; it sees what was committed when it
/// began. Writes take turns, as before. A file that can't run in WAL gets no reader (the store
/// says so), and the reads are answered on the store's connection, as before.
#[derive(uniffi::Object)]
pub struct SqliteStore {
    store: Mutex<ensydo_store_sqlite::SqliteStore>,
    /// `None` when the store has no second connection (see above).
    reader: Option<Mutex<ensydo_store_sqlite::SqliteReader>>,
}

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
        faults::watch();
        let open = |reason: String| StoreError::Open { reason };
        let key = LocalKey::from_stored(key).map_err(|e| open(e.to_string()))?;
        let seed = Zeroizing::new(seed);
        let seed = Zeroizing::new(
            <[u8; 32]>::try_from(seed.as_slice())
                .map_err(|_| open("the seed isn't 32 bytes".to_owned()))?,
        );
        let store =
            ensydo_store_sqlite::SqliteStore::open(path, key, &seed).map_err(|e| open(e.0))?;
        store.in_use().map_err(|e| open(e.0))?;
        // No reader (not WAL, say): the reads wait for writes, but they work.
        let reader = store.reader().ok().map(Mutex::new);
        Ok(Self {
            store: Mutex::new(store),
            reader,
        })
    }

    /// Carries out a storage request of the core's: its effect as the core sent it (JSON and
    /// bytes, `{"effect":"storage","op":…}`), its answer out, ready for `Core.resolve` under the
    /// request's id. A failure of the store is the answer `failed`, not an exception. Reads
    /// and writes may be carried out on different threads at once: a read never waits for a
    /// write (with a reader; see the type).
    ///
    /// # Errors
    /// When the input isn't a storage request (another effect is refused, so a server's or the
    /// sync loop's request never reaches the store).
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn answer(&self, json: &str, bytes: Vec<u8>) -> Result<Message, StoreError> {
        #[cfg(debug_assertions)]
        if json == faults::for_tests::PANIC {
            let _held = self.store.lock().map_err(|_| StoreError::Poisoned)?;
            faults::for_tests::panic_if_asked(json);
        }
        let answer = self.carry(storage_op(json, &bytes)?)?;
        Ok(to_parts(&answer)
            .map_err(|e| StoreError::Encode {
                reason: e.to_string(),
            })?
            .into())
    }

    /// Carries out a storage request as [`SqliteStore::answer`] does, its answer kept as it is
    /// for [`Core::resolve_stored`]: no JSON, however many records it holds. The shell calls it
    /// on a thread of the store's, so the core's thread doesn't wait for SQLite and the opening
    /// of every record (crates/docs/core-pattern.md, "The driver contract", rule 3).
    ///
    /// # Errors
    /// As [`SqliteStore::answer`].
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn carry_out(&self, json: &str, bytes: Vec<u8>) -> Result<Arc<Stored>, StoreError> {
        let answer = self.carry(storage_op(json, &bytes)?)?;
        Ok(Arc::new(Stored(Mutex::new(Some(answer)))))
    }
}

/// A storage request's answer, kept in Rust between [`SqliteStore::carry_out`] and
/// [`Core::resolve_stored`] (once).
#[derive(uniffi::Object)]
pub struct Stored(Mutex<Option<ensydo_core::Answer>>);

impl SqliteStore {
    /// Carries out `op`: a read on the reader, a write on the store (see the type).
    fn carry(&self, op: ensydo_core::StorageOp) -> Result<ensydo_core::Answer, StoreError> {
        // Only the lock the op needs is taken: a write never waits for a read, nor fails on a
        // reader that panicked earlier.
        let read = match &self.reader {
            Some(reader) if op.is_read() => reader
                .lock()
                .map_err(|_| StoreError::Poisoned)?
                .answer_read(op),
            _ => Err(op),
        };
        Ok(match read {
            Ok(answer) => answer,
            Err(op) => self
                .store
                .lock()
                .map_err(|_| StoreError::Poisoned)?
                .answer(op),
        })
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
mod panic_boundary;

#[cfg(test)]
mod tests {
    use ensydo_core::StorageOp;

    use super::{Core, StoreError, compute, storage_op};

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

    /// The app reads screens and previews quick add at frame rate: neither may wait for a step
    /// the core is busy with (a big sync page being applied).
    #[test]
    fn screens_and_quick_add_read_while_the_core_is_busy() {
        let core = std::sync::Arc::new(Core::new());
        let start = r#"{"feature":"screens","event":"start","now":1797395400000,
            "zone":"America/New_York","me":"u1","inboxName":"Inbox",
            "language":{"language":"en","dayFirst":false}}"#;
        let ids = |m: &super::Message| -> Vec<u32> {
            let asked: Vec<serde_json::Value> = serde_json::from_str(&m.json).unwrap();
            let id = |r: &serde_json::Value| u32::try_from(r["id"].as_u64().unwrap()).unwrap();
            asked.iter().map(id).collect()
        };
        let none = r#"{"answer":"meta","value":null}"#;
        // The kept screens (none), then the spaces (none) and every record (none).
        let asked = core.update(start, Vec::new()).unwrap();
        let asked = core.resolve(ids(&asked)[0], none, Vec::new()).unwrap();
        let [spaces, all] = ids(&asked)[..2] else {
            panic!("{}", asked.json)
        };
        core.resolve(spaces, none, Vec::new()).unwrap();
        core.resolve(all, r#"{"answer":"records","records":[]}"#, Vec::new())
            .unwrap();
        let today = r#"{"screen":"today"}"#;
        let show = format!(r#"{{"feature":"screens","event":"show","key":{today}}}"#);
        core.update(&show, Vec::new()).unwrap();

        // The core's thread is held, as by a long step, until `release` is sent.
        let (release, held) = std::sync::mpsc::channel::<()>();
        let (started, running) = std::sync::mpsc::channel::<()>();
        let busy = std::thread::spawn({
            let core = std::sync::Arc::clone(&core);
            move || {
                core.call(move |_| {
                    started.send(()).unwrap();
                    held.recv().unwrap();
                })
            }
        });
        running.recv().unwrap();

        // Read on another thread, so a read that waited for the core fails here instead of hanging.
        let (read, reads) = std::sync::mpsc::channel();
        std::thread::spawn({
            let core = std::sync::Arc::clone(&core);
            move || {
                let model = core.screen(today).unwrap().unwrap();
                let preview = core
                    .quick_add(
                        r#"{"text":"Call Bo tomorrow","ignored":[],"now":1797395400000,"note":false}"#,
                    )
                    .unwrap();
                let _sent = read.send((model, preview));
            }
        });
        let (model, preview) = reads
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("the reads waited for the busy core");
        assert!(model.contains(r#""today":"2026-12-15""#), "{model}");
        assert!(preview.contains("2026-12-16"), "{preview}");

        release.send(()).unwrap();
        busy.join().unwrap().unwrap();
    }

    /// A storage request carried out by the store and resolved without JSON: the core goes on
    /// as with the answer in JSON, and an answer resolved twice is refused (`decode`: the
    /// request stays open).
    #[test]
    #[expect(
        clippy::disallowed_methods,
        reason = "the store's file, in a directory of its own"
    )]
    fn a_stored_answer_is_resolved_once() {
        let dir = std::env::temp_dir().join(format!("ensydo-uniffi-stored-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("store.db");
        let store = super::SqliteStore::open(
            path.to_str().unwrap(),
            "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=",
            vec![7; 32],
        )
        .unwrap();
        let core = Core::new();
        let start = r#"{"feature":"screens","event":"start","now":1797395400000,
            "zone":"America/New_York","me":"u1","inboxName":"Inbox",
            "language":{"language":"en","dayFirst":false}}"#;
        let asked = |m: super::Message| -> (u32, String) {
            let v: serde_json::Value = serde_json::from_str(&m.json).unwrap();
            let r = v
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["effect"]["effect"] == "storage" && r["effect"]["key"] != "spaces")
                .unwrap();
            (
                u32::try_from(r["id"].as_u64().unwrap()).unwrap(),
                r["effect"].to_string(),
            )
        };
        let (id, effect) = asked(core.update(start, Vec::new()).unwrap());
        assert!(effect.contains("getMeta"), "{effect}");
        let kept = store.carry_out(&effect, Vec::new()).unwrap();
        let (id_all, effect) = asked(core.resolve_stored(id, &kept).unwrap());
        assert!(effect.contains(r#""op":"all""#), "{effect}");
        assert!(matches!(
            core.resolve_stored(id_all, &kept),
            Err(super::CoreError::Decode { .. })
        ));
        let all = store.carry_out(&effect, Vec::new()).unwrap();
        core.resolve_stored(id_all, &all).unwrap();
        let today = core.screen(r#"{"screen":"today"}"#).unwrap();
        assert!(today.is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A read is answered on the reader while a write holds the store's lock: it doesn't wait for
    /// it. This only covers the binding's two locks; that SQLite lets a read through a write
    /// transaction is the store's test (`a_read_on_the_reader_returns_while_a_write_is_open`),
    /// and the next test runs both at once on a file.
    #[test]
    #[expect(
        clippy::disallowed_methods,
        reason = "the store's file, in a directory of its own"
    )]
    fn a_read_is_answered_while_a_write_holds_the_store() {
        let dir = std::env::temp_dir().join(format!("ensydo-uniffi-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("store.db");
        let store = std::sync::Arc::new(
            super::SqliteStore::open(
                path.to_str().unwrap(),
                "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=",
                vec![7; 32],
            )
            .unwrap(),
        );
        let writing = store.store.lock().unwrap();
        let (read, reads) = std::sync::mpsc::channel();
        std::thread::spawn({
            let store = std::sync::Arc::clone(&store);
            move || {
                let get = r#"{"effect":"storage","op":"getMany","ids":["a"]}"#;
                let _sent = read.send(store.answer(get, Vec::new()).map(|m| m.json));
            }
        });
        let answer = reads
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("the read waited for the write")
            .unwrap();
        assert_eq!(answer, r#"{"answer":"many","records":[null]}"#);
        drop(writing);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Real writes on one thread and reads on another at once, on a file: every read is answered
    /// (none fails on a busy file), and every write lands.
    #[test]
    #[expect(
        clippy::disallowed_methods,
        reason = "the store's file, in a directory of its own"
    )]
    fn reads_and_writes_run_at_once_on_a_file() {
        let dir = std::env::temp_dir().join(format!("ensydo-uniffi-both-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("store.db");
        let store = std::sync::Arc::new(
            super::SqliteStore::open(
                path.to_str().unwrap(),
                "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=",
                vec![7; 32],
            )
            .unwrap(),
        );
        assert!(store.reader.is_some(), "a file store has a reader");
        let writes = std::thread::spawn({
            let store = std::sync::Arc::clone(&store);
            move || {
                for n in 0..100 {
                    let put = format!(
                        r#"{{"effect":"storage","op":"putIfUnchanged","rows":[{{"baseRev":0,
                        "baseSeq":0,"record":{{"id":"a{n}","spaceId":"s","keyId":"k","payload":null,
                        "seq":0,"dirty":false,"rev":1,"synced":null,"pending":{{"space_id":"s",
                        "id":"a{n}","key_id":"k","seq":2,"ciphertext":{{"$bytes":[1,2]}}}}}}}}]}}"#
                    );
                    let m = store.answer(&put, vec![9, 7, 8]).unwrap();
                    assert!(!m.json.contains("failed"), "{}", m.json);
                }
            }
        });
        while !writes.is_finished() {
            let get = r#"{"effect":"storage","op":"getMany","ids":["a0","a50"]}"#;
            let m = store.answer(get, Vec::new()).unwrap();
            assert!(m.json.starts_with(r#"{"answer":"many""#), "{}", m.json);
        }
        writes.join().unwrap();
        let get = r#"{"effect":"storage","op":"getMany","ids":["a99"]}"#;
        let m = store.answer(get, Vec::new()).unwrap();
        assert!(m.json.contains(r#""id":"a99""#), "{}", m.json);
        drop(store);
        std::fs::remove_dir_all(&dir).unwrap();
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

    #[test]
    fn compute_answers_a_compute_effect_and_refuses_others() {
        let effect = r#"{"effect":"compute","op":"loginKeys","email":"a@b","password":"x",
            "params":{"kdf":{"alg":"argon2id13","opslimit":1,"memlimit":8192},"labels":2},
            "fresh":false}"#;
        let answer = compute(effect, Vec::new()).ok();
        assert!(answer.is_some_and(|m| m.json.contains(r#""answer":"computed""#)));
        let other = compute(r#"{"effect":"sync","op":"pushSoon"}"#, Vec::new());
        assert!(matches!(other, Err(super::CoreError::Decode { .. })));
    }
}
