//! Port of the TS core's `sync/engine.ts`: [`SyncEngine`] keeps local records in sync with
//! the server (pulls and merges, pushes with the `base_seq` check, merges and retries on
//! conflicts). Each method names the TS method it ports; `sync/engine.test.ts` on the WASM shim
//! checks them.
//!
//! How it maps:
//! - Async methods take `&self`, as the JS shell calls the engine while a sync runs. State lives
//!   in a `RefCell` ([`State`]), never borrowed across an `.await` (clippy
//!   `await_holding_refcell_ref` is on). The kernel names no executor.
//! - The promises TS keeps become [`crate::sync::gate`]: `running` is the [`SyncRun`] in
//!   [`State`], `logging` the `log_lock` [`Lock`], `personalRekeyed` the `rekeyed` [`Gate`].
//! - What TS starts without awaiting (`void this.log(…)` in `writeMany`) is queued in [`State`]
//!   and done by the next [`SyncEngine::history_written`], which every reader awaits first (as
//!   TS's do); the shell (ensydo-wasm) starts it after each write, so it runs behind the edit as
//!   in TS.
//! - Payloads are JSON objects ([`Obj`]), as merge.rs takes them.
//! - Derivations TS caches as promises (`idKey`, `identity`, `reminderKey`) are synchronous
//!   here and cached as values.
//! - What the engine calls in the repo layer (`repo/moved.ts`'s `rejoinMoved`) is the kernel's
//!   too: [`crate::moved::rejoin_moved`].

mod ahead;
mod backup;

pub use backup::{
    BackupInfo, BackupRecord, BackupRecords, BackupSpace, RestoreOptions, RestoreResult,
};
mod deletions;
mod inbox;
mod keyring;
mod pull;
pub(crate) use pull::parse_iso_ms;
mod push;
mod receive;
mod restored;
mod revived;
mod trash;
mod typing;
pub use typing::Save;
mod write;

use std::cell::{Cell, RefCell, RefMut};
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_types::payload::fill_empty;
use ensydo_types::protocol::{IDENTITY_EPOCH, MAX_PAYLOAD_BYTES, Purge, PurgedRecord, SpaceInfo};
use indexmap::{IndexMap, IndexSet};
use serde::{Deserialize, Deserializer, Serialize};
use zeroize::Zeroizing;

use crate::hlc::Hlc;
use crate::merge::{MergeError, Obj, max_t};
use crate::moved::later_written;
use crate::sodium::Key;
use crate::sync::gate::{Gate, Lock};
use crate::sync::shell::Shell;
use crate::sync::storage::{Sent, StorageAdapter, StorageError};
use crate::sync::transport::{FileRef, Transport, TransportError};

/// `RecordTooLargeError`, `LockedError`, `NewerDataError` and what else a call fails with.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum EngineError {
    /// `LockedError`: syncing needs the master key, which a locked engine doesn't have yet.
    #[error("Locked")]
    Locked,
    /// `RecordTooLargeError`
    #[error(
        "Too large to save ({} KB, the limit is {} KB)",
        bytes.div_ceil(1024),
        MAX_PAYLOAD_BYTES / 1024
    )]
    RecordTooLarge {
        /// The payload's size as JSON, in UTF-8 bytes.
        bytes: usize,
    },
    /// `NewerDataError`
    #[error(
        "The data on this device is from a newer version of the app (schema {schema}): update the app to open it."
    )]
    NewerData {
        /// The local data's payload schema.
        schema: f64,
    },
    /// The storage threw.
    #[error(transparent)]
    Storage(#[from] StorageError),
    /// The transport threw (`HttpError` or anything else).
    #[error(transparent)]
    Transport(#[from] TransportError),
    /// A payload merge refused its input.
    #[error(transparent)]
    Merge(#[from] MergeError),
    /// A key derivation or sealing failed.
    #[error(transparent)]
    Key(#[from] crate::keys::KeyError),
    /// A hook the engine awaits threw (`openRecords`, `beforeMerge`): TS's call rejects with
    /// what it threw.
    #[error(transparent)]
    Shell(#[from] crate::sync::shell::ShellError),
    /// The record a write was for was there when it was looked up, and gone when the write began
    /// (a sync dropped it): nothing was written. Its message.
    #[error("{0}")]
    Went(String),
    /// Anything TS throws as a plain `Error`, with its message.
    #[error("{0}")]
    Other(String),
}

impl EngineError {
    /// The server's `error` when the server refused the call (`HttpError.code`, e.g.
    /// `storage_full` or `update`): the shells' `syncLimitNotice(err.code)`. None for anything else.
    #[must_use]
    pub fn http_code(&self) -> Option<&str> {
        match self {
            Self::Transport(TransportError::Http {
                code: Some(code), ..
            }) if !code.is_empty() => Some(code),
            _ => None,
        }
    }
}

impl From<serde_json::Error> for EngineError {
    fn from(err: serde_json::Error) -> Self {
        // JSON.parse's SyntaxError, as far as a message goes.
        Self::Other(err.to_string())
    }
}

/// What engine calls return.
pub type Result<T, E = EngineError> = core::result::Result<T, E>;

/// `RecordRef`: where a record lives and which key encrypts it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordRef {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// Its key ID. Empty (left out of the JSON): the one who writes picks it (`ensydo-core`'s
    /// sync `write`: its list's current key, else the stored record's).
    #[serde(default)]
    pub key_id: String,
}

/// Writes an `f64` as `JSON.stringify` does a number: integral ones without `.0`.
pub(super) fn js_number<S: serde::Serializer>(
    n: &f64,
    s: S,
) -> core::result::Result<S::Ok, S::Error> {
    Serialize::serialize(&ensydo_types::js::JsNumber(*n), s)
}

/// `Rescued`: a record this device had changed, and not pushed yet, when the server said it was
/// purged: kept instead of dropped.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rescued {
    /// Its ID.
    pub id: String,
    /// Its space.
    pub space_id: String,
    /// Its key ID.
    pub key_id: String,
    /// What it held here.
    #[serde(deserialize_with = "read_filled")]
    pub payload: Obj,
    /// Its last synced version.
    #[serde(default, deserialize_with = "read_filled_option")]
    pub synced: Option<Obj>,
    /// When it was kept (this device's clock, ms).
    #[serde(serialize_with = "js_number")]
    pub at: f64,
    /// Kept as the task of a kept comment only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<bool>,
    /// Only what other devices changed since a move here copied it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partial: Option<bool>,
    /// A partial of what was changed here after a move copied it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<bool>,
    /// A partial's: the records the move here made (`QueuedPurge.copies`), as its purge may be out
    /// before the changes are brought over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copies: Option<Vec<String>>,
    /// Written by a restore and not synced since: the newest time it had in the backup. What's
    /// no newer is as old as the backup, not an edit made here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restored: Option<String>,
}

/// A payload with its fields' empty values (`fill_empty`), as `with_start` reads a record's.
fn read_filled<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Obj, D::Error> {
    let mut p = Obj::deserialize(d)?;
    fill_empty(&mut p);
    Ok(p)
}

/// [`read_filled`], of one that may be missing.
fn read_filled_option<'de, D: Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<Obj>, D::Error> {
    let mut p = Option::<Obj>::deserialize(d)?;
    if let Some(p) = &mut p {
        fill_empty(p);
    }
    Ok(p)
}

/// `QueuedPurge`: a purge waiting to go out (`META_PURGES`), with the records a move copied
/// them to (`copies`, local only).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QueuedPurge {
    /// The purge as the server takes it.
    #[serde(flatten)]
    pub purge: Purge,
    /// The move's copies, which go out first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copies: Option<Vec<String>>,
    /// The copies some of those were joined into (`moved/join.rs`): what they took over goes out
    /// first too.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub joined: Vec<String>,
    /// Queued before the server was restored from a dump (`restart`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub restored: bool,
    /// When a tick was undone, for the finished copy it made: another device's tick of the same
    /// date since keeps the copy, as both have it under the same ID (`leave_ticked`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone: Option<String>,
    /// It never got to the server, as far as this device knew.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unsent: bool,
    /// When it was put in the trash here, or taken out of it, last (the time of its `deletedAt`):
    /// what a restore brings back over the purge stays out of the trash (`merge::out_of_trash`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trashed: Option<String>,
    /// The list that was deleted for good here with the move's copies in it, before they got to
    /// the server: this waits for the server's answer to that (`push_deletions`, AfgZ1ESQ).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gone_with: Option<String>,
    /// The list its copies are in went away for this user, and they with it: what somebody wrote
    /// on it since keeps it where it is (`left_with_news`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub left: bool,
}

/// The server has records in `space` that this device leaves out, as `held` here has their IDs: a
/// list restored under a new ID while the old one is still here. Pulled again once that one goes.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct CrowdedOut {
    /// The space that has the IDs here.
    pub held: String,
    /// The space whose records were left out.
    pub space: String,
    /// Which, by ID: pulled again once one of them is free here (`let_in_freed`). None where an
    /// older version of the app noted it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ids: Vec<String>,
}

/// `MoveBase`: a record a move here copied and purged, as it was then, and its server version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveBase {
    /// Its ID.
    pub id: String,
    /// Its space.
    pub space_id: String,
    /// Its seq then.
    pub seq: u64,
    /// Its payload then.
    #[serde(deserialize_with = "read_filled")]
    pub payload: Obj,
    /// Its last synced version.
    #[serde(default, deserialize_with = "read_filled_option")]
    pub synced: Option<Obj>,
    /// What had gone out of it then without an answer ([`LocalRecord::sent`]): should the server
    /// have one of these, the copy was written on it, not on `synced` (Zyx6h8Tk).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<Sent>,
    /// The newest server version whose changes went to the copy already.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "read_filled_option"
    )]
    pub seen: Option<Obj>,
}

/// `Forget`: a record moved off its legacy derived ID, to delete on the server (`META_FORGETS`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Forget {
    /// Its space (snake case on the wire too: `ForgetRecord`).
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// The seq this device saw.
    pub seq: u64,
    /// Its new ID; none for one that just went.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

/// `FileCheck`: a file to look for on the server, and the record it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileCheck {
    /// The file.
    #[serde(flatten)]
    pub file: FileRef,
    /// Its record.
    pub item: String,
    /// When it was put on the list ahead of its record (ms): it stays there until a record here
    /// names it, for [`FILE_WAIT_MS`] at most. Or when it was first looked for while the server
    /// didn't have its record: it stays as long for that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<i64>,
    /// The server has it, but as that of the record's old ID, and had trouble giving it to
    /// `item`: asked again with every sync, and not looked for till then (`revived.rs`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub give: bool,
}

/// `PullStats` (`SyncEngine.pulled`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PullStats {
    /// Pages pulled.
    pub pages: u64,
    /// Pages that brought no records.
    pub empty: u64,
    /// Records pulled.
    pub records: u64,
    /// Storing and merging, ms.
    pub apply_ms: f64,
    /// The longest page's, ms.
    pub apply_max_ms: f64,
}

/// A history change `writeMany` queues (`log`'s argument).
#[derive(Debug, Clone, PartialEq)]
pub struct HistoryChange {
    /// The list.
    pub space_id: String,
    /// What changed.
    pub entries: Vec<serde_json::Value>,
    /// The ID a moved task had.
    pub moved_from: Option<String>,
    /// What others changed, put here ([`SyncEngine::write_brought`]): entries of their own, or a
    /// title written here just before would be lost in them.
    pub brought: bool,
}

/// `SyncEngineOptions`, minus what the shell and storage are. Its `Debug` shows no key.
#[derive(Clone, Default)]
pub struct Options {
    /// Also the ID of the user's personal space.
    pub user_id: String,
    /// Without it the engine starts locked.
    pub master_key: Option<Key>,
    /// `historyHoldMs` (default [`crate::history::HISTORY_HOLD_MS`]).
    pub history_hold_ms: Option<i64>,
    /// `via`
    pub via: Option<String>,
}

crate::keys::redacted_debug!(Options);

/// A run of `sync` (TS's `running` promise): a call that comes in during it waits for it and gets
/// what it ended with, its error too.
#[derive(Default)]
pub(crate) struct SyncRun {
    /// Shut while it runs.
    pub done: Gate,
    /// What failed it.
    pub failed: RefCell<Option<EngineError>>,
    /// It got to its end (not dropped while it ran).
    pub ended: Cell<bool>,
}

/// The engine's mutable state: TS's private fields.
#[derive(Default)]
pub(crate) struct State {
    pub master_key: Option<Key>,
    /// `running`: the sync running now.
    pub running: Option<Rc<SyncRun>>,
    pub again: bool,
    pub paused_spaces: BTreeSet<String>,
    pub held_purges: BTreeSet<String>,
    pub full_spaces: BTreeSet<String>,
    /// Records the server refused by themselves, by ID: their `rev` and when (ms). Left out of
    /// pushes until they're edited, for an hour at most (`REFUSED_MS`), so they don't hold up
    /// the rest. Still dirty.
    pub refused: BTreeMap<String, (u64, i64)>,
    /// What went out in pushes without an answer, by ID, oldest first: the server may have stored
    /// it. Where it did, that's what the text here was written on ([`SyncEngine::sent_base`]).
    /// Texts and sets are also kept with their record, for the next start (`LocalRecord::sent`),
    /// but there before they go out: only what's here did.
    pub unanswered: BTreeMap<String, Vec<Obj>>,
    /// Purges the server refused by themselves, by ID: when (ms). They stay queued, and are sent
    /// again after `REFUSED_MS`.
    pub refused_purges: BTreeMap<String, i64>,
    /// Lists' deletions the server refused by themselves, by the list's ID: as `refused_purges`.
    pub refused_spaces: BTreeMap<String, i64>,
    pub open_chunks: BTreeMap<String, String>,
    pub flush_next: bool,
    pub moves_to_check: IndexSet<String>,
    /// Those of them a look has taken and isn't through with ([`SyncEngine::rejoin_moved`])
    pub moves_looked_at: BTreeSet<String>,
    /// What moves here had made when the running sync last looked at them after a pull: other
    /// copies wait for its next look before they go out ([`SyncEngine::copies_to_look_at`]). None:
    /// nothing waits.
    pub copies_looked_at: Option<BTreeSet<String>>,
    /// Those a push left for that look that no queue here names ([`crate::moved::made_by_a_look`]).
    pub copies_waited: BTreeSet<String>,
    /// A push left copies for that look.
    pub copies_wait: bool,
    /// The copies of each move cut off before this start that is finished after the next pull
    /// ([`crate::repo::items::finish_cut_moves`]).
    pub cut_moves: Vec<Vec<String>>,
    /// Records a restore brought that the server says it deleted for good, by ID: still here
    /// until [`SyncEngine::revive`] looks at them, and not pushed.
    pub to_revive: BTreeMap<String, PurgedRecord>,
    /// What those came back as since the app started, by their old IDs.
    pub revived: BTreeMap<String, String>,
    /// Tasks a push found deleted for good, with the seq each had here: still here until the pull after it
    /// ([`SyncEngine::drop_pushed_away`]), and not pushed.
    pub pushed_away: Vec<(PurgedRecord, u64)>,
    /// How often giving a file to one of those failed and ended a sync.
    pub file_trouble: u8,
    /// Purged by this engine, until the server has it, with the space each was in.
    pub purged_here: BTreeMap<String, String>,
    /// Lists the pull under way is to be followed by one from the start for (`stay_unmoved`):
    /// the cursors its pages bring don't count for them.
    pub start_over: BTreeSet<String>,
    /// The drafts being restored ([`crate::repo::drafts::restore_draft`]).
    pub restoring: BTreeSet<String>,
    /// What the merge under way left out, not stored yet: the space that has the ID here, the one
    /// it was left out of, and the ID ([`CrowdedOut`]).
    pub crowded_out: BTreeSet<(String, String, String)>,
    /// Nothing went since this device last looked whether what was left out fits now
    /// (`let_in_freed`).
    pub none_freed: bool,
    pub pulled: PullStats,
    /// The description being typed ([`SyncEngine::typed_over`]).
    pub typing: typing::Typing,
    pub held_ms: f64,
    pub saved_clock: Option<String>,
    pub rekey_candidates: IndexSet<String>,
    pub rekey_spaces: IndexSet<String>,
    /// The pull under way, or the one just ended, is this device's first, into a storage without
    /// synced records: `rekey_candidates` and `trash_unsure` have all it brought that needs
    /// another look, so nothing has to read the whole account for it.
    pub first_pull: bool,
    /// What a first pull brought whose trash mark couldn't be judged yet (its task came later,
    /// or its list's role), and the mark the server has.
    pub trash_unsure: BTreeMap<String, bool>,
    /// What went into the trash or came out of it, but whose comments or log couldn't be marked
    /// to follow (a full device): ID → (type, space). Before the next push.
    pub trash_unfollowed: IndexMap<String, (String, String)>,
    /// History `writeMany` queued, not written yet (`void this.log(…)`).
    pub history: Vec<Vec<HistoryChange>>,
    pub id_key: Option<Key>,
    pub identity: Option<crate::keys::Identity>,
    /// An identity epoch given in place of the stored one ([`SyncEngine::give_identity_epoch`]).
    pub given_epoch: Option<u32>,
    pub kem_identity: Option<crate::pq::KemKeyPair>,
    pub reminder_key: Option<Key>,
    pub key_record_ids: BTreeMap<(String, u64), String>,
    pub key_versions: BTreeMap<String, u64>,
    pub unopenable: BTreeMap<String, Zeroizing<Vec<u8>>>,
    /// Those of [`Self::unopenable`] that are sealed with another key than this device's of that
    /// version (not the ones that open, but don't unpack).
    pub other_key: BTreeSet<String>,
    /// The newest key version of each space that was so for, since the app started.
    pub parted: BTreeMap<String, u64>,
    /// Lists something came in for since [`SyncEngine::take_rekeyable`] that may give this device
    /// records to write again under the newest key: a member record, or one under an older key.
    pub rekeyable: BTreeSet<String>,
    pub told_unreadable: BTreeSet<String>,
    pub space_keys: BTreeMap<String, Key>,
    pub profile_keys: BTreeMap<String, Key>,
    pub profile_spaces: Option<(BTreeSet<String>, BTreeSet<String>)>,
    pub server_marks: bool,
    pub trash_backfilled: bool,
    /// `personalRekeyed` was started.
    pub rekey_started: bool,
}

/// `SyncEngine`.
pub struct SyncEngine<St, T, Sh> {
    /// The local storage.
    pub storage: St,
    transport: T,
    /// The app around it.
    pub shell: Sh,
    hlc: RefCell<Hlc>,
    user_id: String,
    history_hold_ms: i64,
    /// `via`
    pub via: Option<String>,
    state: RefCell<State>,
    /// `logging`
    log_lock: Lock,
    /// `personalRekeyed`: shut while it runs.
    rekeyed: Gate,
}

/// `META_*`: the storage's meta keys.
pub mod meta {
    /// `META_CURSORS`
    pub const CURSORS: &str = "cursors";
    /// `META_PULLED`
    pub const PULLED: &str = "pulledAll";
    /// `META_EPOCH`
    pub const EPOCH: &str = "syncEpoch";
    /// `META_SPACES`
    pub const SPACES: &str = "spaces";
    /// `META_SHARES`
    pub const SHARES: &str = "sharesTag";
    /// `META_IDENTITY`
    pub const IDENTITY: &str = "identityEpoch";
    /// `META_PURGES`
    pub const PURGES: &str = "purges";
    /// `META_SPACE_DELETES`
    pub const SPACE_DELETES: &str = "spaceDeletes";
    /// `META_PURGE_LOG`
    pub const PURGE_LOG: &str = "purgeLog";
    /// `META_SPACE_DELETE_LOG`
    pub const SPACE_DELETE_LOG: &str = "spaceDeleteLog";
    /// `META_RESCUED`
    pub const RESCUED: &str = "rescued";
    /// `META_MOVE_BASES`
    pub const MOVE_BASES: &str = "moveBases";
    /// What to look at for what a move left behind (`State::moves_to_check`), until that look
    /// went through: an app closed before it looks with its next sync (7CcmDopG).
    pub const MOVES_TO_CHECK: &str = "movesToCheck";
    /// Copies of tasks moved twice at once here (`purge`), until the look at them went through.
    pub const MADE_TWICE: &str = "madeTwice";
    /// The tasks a look at what a move left behind is moving after it, until they're gone from
    /// where they were (`moved.rs`).
    pub const FOLLOWING: &str = "following";
    /// Versions of notes this device brought over to a moved task, until it's synced
    /// (`moved/carried.rs`, 2YpxOSV5).
    pub const CARRIED_TEXTS: &str = "carriedTexts";
    /// The moves under way: one still there at a start was cut off, and is finished then
    /// (`repo/items.rs`, mpSMH99I).
    pub const CUT_MOVES: &str = "cutMoves";
    /// Copies taken back here that the server may have, in the trash until a sync has shown that
    /// nobody wrote in them: for each, when it went there and its records' IDs, with spaces between
    /// (`repo/trash.rs`, fhuqhhzN).
    pub const TAKEN_BACK: &str = "takenBack";
    /// `META_FILES_AFTER_RESTART`
    pub const FILES_AFTER_RESTART: &str = "filesAfterRestart";
    /// `META_FILES_TO_CHECK`
    pub const FILES_TO_CHECK: &str = "filesToCheck";
    /// `META_REMINDERS_UPLOADED`
    pub const REMINDERS_UPLOADED: &str = "remindersUploaded";
    /// `META_DEVICE`
    pub const DEVICE: &str = "deviceId";
    /// `META_MOVES`
    pub const MOVES: &str = "backupMoves";
    /// In a local profile's own store: the IDs its records got in the accounts it was added to
    /// (`{ account: { old ID: new ID } }`), so adding it again after a log-out doesn't copy them.
    pub const MOVED_INTO: &str = "movedInto";
    /// Which records a restore with [`super::RestoreOptions::keep`] brought (`Brought`).
    pub const BROUGHT: &str = "brought";
    /// The records a restore wrote that weren't here, by ID, until the server has them: one it
    /// says it deleted for good comes back under a new ID (`revived.rs`).
    pub const REVIVING: &str = "reviving";
    /// The newest time each of those had in the backup (`[id, t]`): what's no newer wasn't edited
    /// since. (A list of its own: an app from before reads [`REVIVING`] too.)
    pub const RESTORED: &str = "restored";
    /// Spaces with records left out because another space here has their IDs (`CrowdedOut`).
    pub const CROWDED_OUT: &str = "crowdedOut";
    /// Whether this device pulled its lists once more for what versions from before
    /// [`CrowdedOut::ids`] left out.
    pub const LEFT_OUT_PULLED: &str = "leftOutPulled";
    /// `META_CLOCK`
    pub const CLOCK: &str = "clock";
    /// `META_SCHEMA`
    pub const SCHEMA: &str = "payloadSchema";
    /// `META_LOCAL_FORMAT`
    pub const LOCAL_FORMAT: &str = "localFormat";
    /// `META_ID_KEY`
    pub const ID_KEY: &str = "idKey2";
    /// `META_KEYED_IDS`
    pub const KEYED_IDS: &str = "keyedIds";
    /// `META_FORGETS`
    pub const FORGETS: &str = "forgets";
    /// `META_TRASH_MARKS`
    pub const TRASH_MARKS: &str = "trashMarks";
    /// Records whose trash mark the server needs, in lists the user may only view: they go out
    /// once the user may write there (`SyncEngine::mark_owed`).
    pub const OWED_MARKS: &str = "owedMarks";
    /// `META_FORGET_TOMBSTONES`
    pub const FORGET_TOMBSTONES: &str = "forgetTombstones";
    /// Set once a whole pull looked for spaces that went before this device knew them
    /// (`SyncEngine::unknown_spaces`).
    pub const UNKNOWN_CLEARED: &str = "unknownSpacesCleared";
}

/// `LOCAL_FORMAT`
pub const LOCAL_FORMAT: &str = "1";
/// `KEYED_IDS`
pub const KEYED_IDS: &str = "2";
/// `OPEN_BATCH`: records per `openRecords` call.
pub const OPEN_BATCH: usize = 500;
/// `MERGE_IN_STEPS`: merging this many records or more goes in steps.
pub const MERGE_IN_STEPS: usize = 100;
/// `RESCUED_TYPES`: what people write.
pub const RESCUED_TYPES: [&str; 3] = ["item", "comment", "habit"];
/// `DELETION_LOG_MS`
pub const DELETION_LOG_MS: f64 = 40.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// `FILE_CHECK_AFTER_MS`
pub const FILE_CHECK_AFTER_MS: f64 = 60.0 * 60.0 * 1000.0;
/// How long a file waits for the record that names it ([`FileCheck::since`]): a move or a draft
/// being restored writes it after copying all its files. One cut off never does.
pub const FILE_WAIT_MS: u64 = 24 * 60 * 60 * 1000;
/// `MAX_PUSH_ROUNDS`
pub const MAX_PUSH_ROUNDS: usize = 5;
/// `REENCRYPT_STEP`
pub const REENCRYPT_STEP: usize = 1000;
/// `LOG_STEP`
pub const LOG_STEP: usize = 50;

/// `joinedMark`
pub fn joined_mark(list_id: &str) -> String {
    format!("joined:{list_id}")
}

/// Beside a backup's list in `meta::MOVES`: its new list here is one made again, after the one an
/// earlier restore had made was deleted for good here.
pub fn remade_mark(list_id: &str) -> String {
    format!("remade:{list_id}")
}

/// `spaceKeyId`: `"<space id>:<version>"`.
pub fn space_key_id(space_id: &str, version: u64) -> String {
    format!("{space_id}:{version}")
}

/// `parseKeyId`: `/^(.+):(\d+)$/`.
pub fn parse_key_id(key_id: &str) -> Option<(String, u64)> {
    let (space, version) = key_id.rsplit_once(':')?;
    // `.` matches no line terminator in a JS regex (no `s` flag).
    if space.is_empty()
        || space.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
        || version.is_empty()
        || !version.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    // `Number("…")` of a long digit run: beyond u64 no key version goes.
    Some((space.to_owned(), version.parse().ok()?))
}

/// Reads a JSON array kept in meta (`queue`, `storedSpaces`, …); `[]` when there's none.
pub(crate) async fn meta_list<T: serde::de::DeserializeOwned>(
    storage: &impl StorageAdapter,
    key: &str,
) -> Result<Vec<T>> {
    Ok(match storage.get_meta(key).await? {
        Some(saved) if !saved.is_empty() => serde_json::from_str(&saved)?,
        _ => Vec::new(),
    })
}

/// `identityEpoch`'s reading of a stored value: `Math.min(Number.isInteger(n) && n > 1 ? n : 1,
/// IDENTITY_EPOCH)`, so a huge integer is this build's epoch, not 1.
fn identity_epoch_of(saved: &str) -> u32 {
    let n = crate::js::number(saved);
    if n.is_finite() && n.fract() == 0.0 && n > 1.0 {
        let n = n.min(f64::from(IDENTITY_EPOCH));
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "an integer in (1, IDENTITY_EPOCH], checked"
        )]
        let n = n as u32;
        n
    } else {
        1.min(IDENTITY_EPOCH)
    }
}

/// `storedSpaces`: the spaces as the last pull saw them, without an engine.
///
/// # Errors
/// When storage fails or holds something else.
pub async fn stored_spaces(storage: &impl StorageAdapter) -> Result<Vec<SpaceInfo>> {
    meta_list(storage, meta::SPACES).await
}

/// `storedIdKey`: the ID key a device kept, without an engine.
///
/// # Errors
/// When storage fails or holds something else.
pub async fn stored_id_key(storage: &impl StorageAdapter) -> Result<Option<Zeroizing<Vec<u8>>>> {
    match storage.get_meta(meta::ID_KEY).await? {
        Some(v) if !v.is_empty() => Ok(Some(Zeroizing::new(
            crate::encoding::from_base64(&v).map_err(|e| EngineError::Other(e.to_string()))?,
        ))),
        _ => Ok(None),
    }
}

/// `unsyncedChanges`: how many changes here the server doesn't have yet.
///
/// # Errors
/// When storage fails or holds something else.
pub async fn unsynced_changes(storage: &impl StorageAdapter) -> Result<usize> {
    let type_of = |p: &Option<Obj>| {
        p.as_ref()
            .and_then(|p| p.get("type"))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let edits = storage
        .dirty()
        .await?
        .iter()
        .filter(|r| !matches!(type_of(&r.payload).as_deref(), Some("log" | "device")))
        .count();
    let drafts = meta_list::<Rescued>(storage, meta::RESCUED)
        .await?
        .iter()
        .filter(|k| {
            k.partial != Some(true)
                && k.context != Some(true)
                && matches!(
                    k.payload.get("type").and_then(serde_json::Value::as_str),
                    Some("item" | "comment" | "habit")
                )
        })
        .count();
    let purges = meta_list::<serde_json::Value>(storage, meta::PURGES)
        .await?
        .len();
    let deletes = meta_list::<serde_json::Value>(storage, meta::SPACE_DELETES)
        .await?
        .len();
    Ok(edits + purges + deletes + drafts)
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// The state, for a moment: never held across an `.await`.
    pub(crate) fn st(&self) -> RefMut<'_, State> {
        self.state.borrow_mut()
    }

    /// `wall`: the shell's clock in ms.
    pub(crate) fn wall(&self) -> i64 {
        self.shell.wall()
    }

    fn physical(&self) -> u64 {
        u64::try_from(self.wall()).unwrap_or(0)
    }

    /// The transport.
    pub(crate) fn transport(&self) -> &T {
        &self.transport
    }

    /// `personalSpace`: the user's personal space (key records, settings).
    pub fn personal_space(&self) -> &str {
        &self.user_id
    }

    /// `historyHoldMs`
    pub(crate) fn history_hold_ms(&self) -> i64 {
        self.history_hold_ms
    }

    /// `files`: attachments on the server.
    ///
    /// # Errors
    /// "No file storage" where the transport has none.
    pub fn files(&self) -> Result<&T::Files> {
        self.transport
            .files()
            .ok_or_else(|| EngineError::Other("No file storage".into()))
    }

    /// `locked`
    pub fn locked(&self) -> bool {
        self.state.borrow().master_key.is_none()
    }

    /// The master key, or `LockedError`.
    pub(crate) fn master_key(&self) -> Result<Key> {
        self.state
            .borrow()
            .master_key
            .clone()
            .ok_or(EngineError::Locked)
    }

    /// `unlock`: the rekey of the personal space starts with the next call that waits for it
    /// ([`SyncEngine::personal_rekeyed`]).
    pub fn unlock(&self, master_key: Key) {
        self.st().master_key = Some(master_key);
    }

    /// `hlc.now()`: a fresh HLC timestamp for a local edit.
    pub fn now(&self) -> String {
        let physical = self.physical();
        self.hlc.borrow_mut().now(physical)
    }

    /// `after`: a timestamp for a local edit that overwrites a value stamped `previous`.
    ///
    /// # Errors
    /// For a `previous` that isn't an HLC timestamp.
    pub fn after(&self, previous: &str) -> Result<String> {
        let physical = self.physical();
        self.hlc
            .borrow_mut()
            .after(previous, physical)
            .map_err(|e| EngineError::Other(e.to_string()))
    }

    /// `editClock`: timestamps for one edit, by the previous one of each value.
    ///
    /// Divergence: where `previous` isn't an HLC timestamp and sorts at or after now, TS's
    /// `hlc.after` throws (the edit fails); here it gets now's timestamp, as the callers take a
    /// plain `String`. Only a corrupt stored timestamp gets there.
    pub fn edit_clock(&self) -> impl Fn(&str) -> String + '_ {
        let t = self.now();
        move |previous: &str| {
            if crate::js::cmp_utf16(previous, &t).is_lt() {
                t.clone()
            } else {
                self.after(previous).unwrap_or_else(|_| t.clone())
            }
        }
    }

    /// `hlc.receive`
    pub(crate) fn hlc_receive(&self, remote: &str) -> Result<()> {
        let physical = self.physical();
        self.hlc
            .borrow_mut()
            .receive(remote, physical)
            .map_err(|e| EngineError::Other(e.to_string()))
    }

    /// `hlc.latest()`
    pub fn hlc_latest(&self) -> Option<String> {
        self.hlc.borrow().latest()
    }

    /// `hlc.device`
    pub fn device(&self) -> String {
        self.hlc.borrow().device().to_owned()
    }

    /// `pulled`: pulled pages since the last read (the shell reads and zeroes it).
    pub fn take_pulled(&self) -> PullStats {
        std::mem::take(&mut self.st().pulled)
    }

    /// Whether the clock is past this device's own time, so that its timestamps only count on.
    pub(crate) fn clock_ahead(&self) -> bool {
        self.hlc.borrow().ahead(self.physical())
    }

    /// `saveClock`: remembers the clock after local edits and merges.
    pub(crate) async fn save_clock(&self) -> Result<()> {
        let Some(latest) = self.hlc_latest() else {
            return Ok(());
        };
        if self.state.borrow().saved_clock.as_deref() == Some(latest.as_str()) {
            return Ok(());
        }
        self.st().saved_clock = Some(latest.clone());
        let saved = self.storage.set_meta(meta::CLOCK, &latest).await;
        if saved.is_err() {
            // (Not saved after all: the next edit tries again.)
            self.st().saved_clock = None;
        }
        Ok(saved?)
    }

    /// Before records from elsewhere are stored. Stamps from a clock that runs ahead: this one is
    /// past them on disk before they are, or the app killed in between would stamp what's edited
    /// next below them (8nq2R9Xq). (One that can't be read is the merge's to report.)
    pub(crate) async fn clock_past(&self, payloads: impl Iterator<Item = &Obj>) -> Result<()> {
        for payload in payloads {
            if let Ok(newest) = max_t(payload) {
                let _ = self.hlc_receive(&newest);
            }
        }
        if self.clock_ahead() {
            self.save_clock().await?;
        }
        Ok(())
    }

    /// [`later_written`]; the clock here moves past the times it gives, which may be ahead of it.
    pub(crate) fn later_written(&self, merged: Obj, a: &Obj, b: &Obj) -> Result<Obj> {
        // (They're made from a time that was read: one the clock can't take doesn't come.)
        Ok(later_written(merged, a, b, &mut |t| {
            let _ = self.hlc_receive(t);
        })?)
    }

    /// `spaces`: the spaces the user is in, as of the last sync.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn spaces(&self) -> Result<Vec<SpaceInfo>> {
        stored_spaces(&self.storage).await
    }

    /// Whose each list is, as of the last sync: which one is the Inbox ([`inbox_id_of`]) goes by
    /// it. Read after the lists' records (a pull stores the spaces first).
    ///
    /// [`inbox_id_of`]: crate::view::inbox_id_of
    ///
    /// # Errors
    /// When storage fails.
    pub async fn list_owners(&self) -> Result<crate::view::ListOwners> {
        Ok(crate::view::ListOwners::of(&self.spaces().await?))
    }

    /// `sharesTag`
    ///
    /// # Errors
    /// When storage fails.
    pub async fn shares_tag(&self) -> Result<Option<String>> {
        Ok(match self.storage.get_meta(meta::SHARES).await? {
            Some(saved) if !saved.is_empty() => serde_json::from_str::<Option<String>>(&saved)?,
            _ => None,
        })
    }

    /// `identityEpoch`
    ///
    /// # Errors
    /// When storage fails.
    pub async fn identity_epoch(&self) -> Result<u32> {
        if let Some(epoch) = self.st().given_epoch {
            return Ok(epoch);
        }
        let Some(saved) = self
            .storage
            .get_meta(meta::IDENTITY)
            .await?
            .filter(|s| !s.is_empty())
        else {
            return Ok(IDENTITY_EPOCH);
        };
        Ok(identity_epoch_of(&saved))
    }

    /// `pulledAll`
    ///
    /// # Errors
    /// When storage fails.
    pub async fn pulled_all(&self) -> Result<bool> {
        Ok(self
            .storage
            .get_meta(meta::PULLED)
            .await?
            .is_some_and(|s| !s.is_empty()))
    }

    /// `cursors`: how far this device has pulled each space.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn cursors(&self) -> Result<serde_json::Map<String, serde_json::Value>> {
        Ok(match self.storage.get_meta(meta::CURSORS).await? {
            Some(saved) if !saved.is_empty() => serde_json::from_str(&saved)?,
            _ => serde_json::Map::new(),
        })
    }

    /// Whether this app ever synced: what it has may be on the server then, whatever it knows of
    /// it (a push that got no answer, another window's).
    pub(crate) async fn ever_synced(&self) -> Result<bool> {
        let cursors = self.storage.get_meta(meta::CURSORS).await?;
        Ok(cursors.is_some_and(|c| !c.is_empty()))
    }

    /// `queue`: a JSON array kept in meta.
    pub(crate) async fn queue<Q: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Vec<Q>> {
        meta_list(&self.storage, key).await
    }

    /// `rescued`: the records kept from purges (Drafts).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn rescued(&self) -> Result<Vec<Rescued>> {
        self.queue(meta::RESCUED).await
    }

    /// `keysChanged`: a contact or key record changed.
    pub(crate) fn keys_changed(&self) {
        let mut st = self.st();
        st.space_keys.clear();
        st.profile_keys.clear();
        st.profile_spaces = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_epoch_reads_as_ts() {
        assert_eq!(identity_epoch_of("1"), 1);
        assert_eq!(identity_epoch_of("0"), 1);
        assert_eq!(identity_epoch_of("1.5"), 1);
        assert_eq!(identity_epoch_of("nope"), 1);
        assert_eq!(identity_epoch_of("2"), IDENTITY_EPOCH.min(2));
        // Above u32: TS's Math.min gives this build's epoch.
        assert_eq!(identity_epoch_of("99999999999"), IDENTITY_EPOCH);
        assert_eq!(identity_epoch_of("1e300"), IDENTITY_EPOCH);
        assert_eq!(identity_epoch_of("Infinity"), 1);
    }

    /// What a move kept is read with its fields' empty values, each version of it.
    #[test]
    fn a_kept_move_is_read_with_empty_values() {
        let task = |body: &str| {
            format!(
                r#"{{"type":"item","schema":4,"t":"1","fields":{{"title":"a","body":{body}}}}}"#
            )
        };
        let of = |body: &str| {
            let p = task(body);
            serde_json::from_str::<MoveBase>(&format!(
                r#"{{"id":"a","spaceId":"s","seq":1,"payload":{p},"synced":{p},"seen":{p}}}"#
            ))
            .unwrap()
        };
        assert_eq!(of("null"), of(r#""""#));
        let without = format!(
            r#"{{"id":"a","spaceId":"s","seq":1,"payload":{}}}"#,
            task("null")
        );
        let kept: MoveBase = serde_json::from_str(&without).unwrap();
        assert_eq!((kept.synced, kept.seen), (None, None));
    }
}

#[cfg(test)]
mod redaction_tests {
    use super::Options;

    #[test]
    fn options_show_no_master_key() {
        let opts = Options {
            master_key: Some(zeroize::Zeroizing::new([42; 32])),
            ..Options::default()
        };
        assert_eq!(format!("{opts:?}"), "Options { .. }");
    }
}
