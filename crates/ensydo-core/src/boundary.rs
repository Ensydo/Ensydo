//! What crosses between the core and a shell besides events: effect requests, answers, the view
//! and the shell's mistakes (`crates/docs/core-pattern.md`, "The boundary"). Plain values with
//! serde derives; the binding crates choose the encoding.

use base64ct::{Base64, Encoding as _};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::keys::{KdfParams, LoginParams};
use serde::{Deserialize, Serialize};

use crate::features::account::Sensitive;

/// The id the shell answers a request with ([`crate::Core::resolve`]).
pub type RequestId = u32;

/// Something the core asks the shell to do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Request {
    /// The id to answer with; `None` for a notification, which is never answered.
    pub id: Option<RequestId>,
    /// What to do.
    pub effect: Effect,
}

/// What a [`Request`] asks for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "effect", rename_all = "camelCase")]
pub enum Effect {
    /// Read or write local storage; answered with the [`Answer`] its op names.
    Storage(StorageOp),
    /// Tell the sync loop; a notification.
    Sync(SyncOp),
    /// Call the server; answered with the [`Answer`] its op names. The sync engine and the
    /// account and sharing flows ask.
    Server(ServerOp),
    /// Shown screens' models changed: read each with [`crate::Core::screen`]. A notification
    /// (`screens` feature).
    #[cfg(feature = "screens")]
    Screens {
        /// Which.
        changed: Vec<crate::screens::ScreenKey>,
    },
    /// Heavy pure work (Argon2) the shell runs off the core's thread, on a worker or a background
    /// dispatcher, with [`crate::compute`]; answered with the [`Answer`] its op names. Never run
    /// it on the UI thread nor the core's own (`crates/docs/core-pattern.md`, "Heavy work off the
    /// core's thread"). The account flows ask.
    Compute(ComputeOp),
    /// Fetch an external calendar, or when to send the next `tick` for it (`screens` feature;
    /// [`crate::screens::calendars`]).
    #[cfg(feature = "screens")]
    Calendar(crate::screens::calendars::CalendarOp),
    /// A passkey ceremony ([`crate::features::account::passkeys`]): WebAuthn in a browser,
    /// Credential Manager on Android; answered with [`Answer::Passkey`] or
    /// [`Answer::PasskeyFailed`]. Its answer holds the PRF output: never logged.
    #[cfg(feature = "screens")]
    Passkey(crate::features::account::passkeys::PasskeyOp),
    /// A request to the person's own model ([`crate::features::ask`], `screens` feature), which
    /// the shell sends straight there: what it owes is with [`crate::features::ask::request::ModelOp`].
    #[cfg(feature = "screens")]
    Model(crate::features::ask::request::ModelOp),
    /// An account flow's notification ([`crate::features::account`]).
    Account(crate::features::account::AccountOp),
    /// A sharing flow's notification ([`crate::features::sharing`], `screens` feature).
    #[cfg(feature = "screens")]
    Sharing(crate::features::sharing::SharingOp),
    /// An access flow's notification ([`crate::features::access`], `screens` feature).
    #[cfg(feature = "screens")]
    Access(crate::features::access::AccessOp),
    /// A groups flow's notification ([`crate::features::groups`], `screens` feature).
    #[cfg(feature = "screens")]
    Groups(crate::features::groups::GroupsOp),
    /// A view link flow's notification ([`crate::features::view_links`], `screens` feature).
    #[cfg(feature = "screens")]
    ViewLinks(crate::features::view_links::ViewLinksOp),
    /// A files flow's notification ([`crate::features::files`]).
    Files(crate::features::files::FilesOp),
    /// Move file bytes between the shell's storage, the network and the core, a piece at a time
    /// ([`TransferOp`]); answered with the [`Answer`] its op names.
    Transfer(TransferOp),
    /// The view changed: read [`crate::Core::view`]. A notification, at most one per call and
    /// always the last request.
    Render,
}

/// The storage effects: `packages/kernel/src/shell/sync/storage.ts` `StorageAdapter`'s methods as
/// requests, each run by the shell in one transaction of its store. An op is added with the
/// first feature that needs it (the full mapping: `crates/docs/core-pattern.md`). Its `Debug` hides
/// meta values: one is the key to Ask's model.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum StorageOp {
    /// Every record of a space (`bySpace`). Answer: [`Answer::Records`].
    BySpace {
        /// The space.
        space_id: String,
    },
    /// The records with these ids, in this order (`getMany`). Answer: [`Answer::Many`].
    GetMany {
        /// The record ids.
        ids: Vec<String>,
    },
    /// Writes every row whose stored `rev`, `seq` (0 when missing), pending copy's `seq` (none
    /// when missing) and noted pushes are still its `base_rev`, `base_seq`, `base_pending_seq` and
    /// `base_sent` ([`PutRow::unmoved`]), all rows or none, in one transaction: `modify` as a
    /// compare-and-set. All four, because the sync engine changes a record without bumping `rev`
    /// (a push acknowledged, a server version merged into a clean record: `seq` moves), keeps a
    /// server version it can't read yet as `pending` without touching either (only the pending
    /// copy moves), and notes what a push sends, or takes in that it arrived, touching none of
    /// them (`LocalRecord::sent`). Answer: [`Answer::Put`].
    PutIfUnchanged {
        /// The rows.
        rows: Vec<PutRow>,
    },
    // The rest are the sync engine's (`features::sync`), one per `StorageAdapter` method.
    /// Every record (`all`). Answer: [`Answer::Records`].
    All,
    /// Every record's id, `rev` and `seq`, nothing decrypted: what the screens compare after a
    /// sync, to read only what moved. Answer: [`Answer::Versions`].
    Versions,
    /// Every list's own record (`listRecords`). Answer: [`Answer::Records`].
    ListRecords,
    /// Items whose parent, and comments whose task, is one of `parents` (`childrenOf`). Answer:
    /// [`Answer::Records`].
    ChildrenOf {
        /// The parents' ids.
        parents: Vec<String>,
    },
    /// The items tagged `tag` or a tag inside it (`work` finds `Work/meeting`), in any spelling;
    /// a superset is fine (the core checks each one's tags), so a store without a tag index may
    /// answer every record (zQK6zDIE: a tag's rename or removal reads only its tasks). Answer:
    /// [`Answer::Records`].
    Tagged {
        /// The tag.
        tag: String,
    },
    /// The habitLogs of habit `habit` in space `space_id`: what a check-in reads. A superset is
    /// fine (the core checks each record), so a store without an index of them may answer the
    /// whole space. Answer: [`Answer::Records`].
    HabitLogs {
        /// The habit's space.
        space_id: String,
        /// The habit's id.
        habit: String,
    },
    /// Records with local changes and a payload (`dirty`). Answer: [`Answer::Records`].
    Dirty,
    /// Records with a server version waiting (`pending`). Answer: [`Answer::Records`].
    Pending,
    /// Deletes records; missing ids are ignored (`remove`). Answer: [`Answer::Done`].
    Remove {
        /// The record ids.
        ids: Vec<String>,
    },
    /// Deletes each record whose `rev` is still the one given, in one transaction
    /// (`removeUnchanged`); a missing one counts as deleted. Answer: [`Answer::Ids`], the ids
    /// that had changed and stay.
    RemoveUnchanged {
        /// The records and the `rev` each must still have.
        revs: Vec<RevOf>,
    },
    /// A meta value (`getMeta`). Answer: [`Answer::Meta`].
    GetMeta {
        /// Its key.
        key: String,
    },
    /// Writes a meta value (`setMeta`). Answer: [`Answer::Done`].
    SetMeta {
        /// Its key.
        key: String,
        /// The value.
        value: String,
    },
    /// Writes a meta value only while it's still `expected` (`None`: missing): `updateMeta` as a
    /// compare-and-set. Answer: [`Answer::Put`], with the key as the conflict when it had moved.
    SetMetaIf {
        /// Its key.
        key: String,
        /// The value the core read.
        expected: Option<String>,
        /// The value to write.
        value: String,
    },
    /// Deletes every record and meta value, and the calendars kept (`clear`). Answer:
    /// [`Answer::Done`].
    Clear,
    /// Every external calendar file kept on this device (local, never synced). Answer:
    /// [`Answer::Calendars`].
    Calendars,
    /// Keeps a calendar file, replacing the one kept under its id. Answer: [`Answer::Done`].
    PutCalendar {
        /// The whole entry.
        calendar: Box<CachedCalendar>,
    },
    /// The kept file was found unchanged: only when it was checked and its validators are
    /// written, not the file again (nothing when none is kept under `id`). Answer:
    /// [`Answer::Done`].
    TouchCalendar {
        /// The calendar's id.
        id: String,
        /// When it was found unchanged (ms).
        checked_at: i64,
        /// The answer's `ETag`.
        etag: Option<String>,
        /// The answer's `Last-Modified`.
        last_modified: Option<String>,
    },
    /// Forgets the files of calendars that are gone. Answer: [`Answer::Done`].
    RemoveCalendars {
        /// Their ids.
        ids: Vec<String>,
    },
}

impl std::fmt::Debug for StorageOp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BySpace { space_id } => f
                .debug_struct("BySpace")
                .field("space_id", space_id)
                .finish(),
            Self::GetMany { ids } => f.debug_struct("GetMany").field("ids", ids).finish(),
            Self::PutIfUnchanged { rows } => f
                .debug_struct("PutIfUnchanged")
                .field("rows", rows)
                .finish(),
            Self::All => f.write_str("All"),
            Self::Versions => f.write_str("Versions"),
            Self::ListRecords => f.write_str("ListRecords"),
            Self::ChildrenOf { parents } => f
                .debug_struct("ChildrenOf")
                .field("parents", parents)
                .finish(),
            Self::Tagged { tag } => f.debug_struct("Tagged").field("tag", tag).finish(),
            Self::HabitLogs { space_id, habit } => f
                .debug_struct("HabitLogs")
                .field("space_id", space_id)
                .field("habit", habit)
                .finish(),
            Self::Dirty => f.write_str("Dirty"),
            Self::Pending => f.write_str("Pending"),
            Self::Remove { ids } => f.debug_struct("Remove").field("ids", ids).finish(),
            Self::RemoveUnchanged { revs } => f
                .debug_struct("RemoveUnchanged")
                .field("revs", revs)
                .finish(),
            Self::GetMeta { key } => f.debug_struct("GetMeta").field("key", key).finish(),
            Self::SetMeta { key, value: _ } => f
                .debug_struct("SetMeta")
                .field("key", key)
                .field("value", &Hidden)
                .finish(),
            Self::SetMetaIf {
                key,
                expected,
                value: _,
            } => f
                .debug_struct("SetMetaIf")
                .field("key", key)
                .field("expected", &expected.as_ref().map(|_| Hidden))
                .field("value", &Hidden)
                .finish(),
            Self::Clear => f.write_str("Clear"),
            Self::Calendars => f.write_str("Calendars"),
            Self::PutCalendar { calendar } => f
                .debug_struct("PutCalendar")
                .field("calendar", calendar)
                .finish(),
            Self::TouchCalendar {
                id,
                checked_at,
                etag,
                last_modified,
            } => f
                .debug_struct("TouchCalendar")
                .field("id", id)
                .field("checked_at", checked_at)
                .field("etag", etag)
                .field("last_modified", last_modified)
                .finish(),
            Self::RemoveCalendars { ids } => {
                f.debug_struct("RemoveCalendars").field("ids", ids).finish()
            }
        }
    }
}

/// An external calendar's file as this device keeps it (`storage.ts` `CachedCalendar`, plus
/// `checkedAt`, which the web keeps in `localStorage`): sealed with the storage key like the
/// records, never synced.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedCalendar {
    /// The calendar record's id.
    pub id: String,
    /// The link it was fetched from (the record's, as stored): a kept file for another link is
    /// ignored.
    pub url: String,
    /// The ICS file as UTF-8; empty when none was ever fetched (only an error).
    #[serde(with = "ensydo_types::parts::bytes")]
    pub body: Vec<u8>,
    /// `calendarContentHash` of the body.
    pub hash: Option<String>,
    /// The `ETag` it came with.
    pub etag: Option<String>,
    /// The `Last-Modified` it came with.
    pub last_modified: Option<String>,
    /// When it was last fetched (ms).
    pub fetched_at: i64,
    /// When it was last found unchanged (ms), 0 if never.
    #[serde(default)]
    pub checked_at: i64,
    /// The last fetch's error code (`upstream:404`, `timeout`, `not_calendar`…), or none.
    pub error: Option<String>,
}

impl StorageOp {
    /// Whether the op only reads (`GetMany`, `All`, `Versions`, `BySpace`, `ListRecords`,
    /// `ChildrenOf`, `Tagged`, `HabitLogs`, `Dirty`, `Pending`, `GetMeta`, `Calendars`): a shell
    /// may answer it on a second connection.
    #[must_use]
    pub const fn is_read(&self) -> bool {
        match self {
            Self::BySpace { .. }
            | Self::GetMany { .. }
            | Self::All
            | Self::Versions
            | Self::ListRecords
            | Self::ChildrenOf { .. }
            | Self::Tagged { .. }
            | Self::HabitLogs { .. }
            | Self::Dirty
            | Self::Pending
            | Self::GetMeta { .. }
            | Self::Calendars => true,
            Self::PutIfUnchanged { .. }
            | Self::Remove { .. }
            | Self::RemoveUnchanged { .. }
            | Self::SetMeta { .. }
            | Self::SetMetaIf { .. }
            | Self::Clear
            | Self::PutCalendar { .. }
            | Self::TouchCalendar { .. }
            | Self::RemoveCalendars { .. } => false,
        }
    }
}

/// Stands for a value that isn't shown in `Debug`.
struct Hidden;

impl std::fmt::Debug for Hidden {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("..")
    }
}

/// One row of [`StorageOp::RemoveUnchanged`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevOf {
    /// The record id.
    pub id: String,
    /// The `rev` it must still have.
    pub rev: u64,
}

/// The server calls of the TS core's `sync/transport.ts`, as HTTP requests the core builds
/// (`fetchTransport`'s, from `ensydo_kernel::sync::transport`): the shell only sends them. And
/// [`ServerOp::Wait`], the core's only use of a timer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ServerOp {
    /// Sends a request to the server's API: `path` goes under its base (`/api`), with the
    /// shell's credentials (the web's `credentials: 'same-origin'`, the session elsewhere).
    /// Answer: [`Answer::Response`] with whatever status came back, or [`Answer::Failed`] when
    /// there was no answer (offline, a dropped connection, a timeout): a sync tries again later.
    Fetch {
        /// The method.
        method: Method,
        /// The path under the API's base, e.g. `/sync/pull`.
        path: String,
        /// The headers, `[name, value]`, e.g. `content-type`.
        headers: Vec<(String, String)>,
        /// The body (MessagePack for the sync endpoints).
        #[serde(with = "ensydo_types::parts::bytes")]
        body: Vec<u8>,
        /// Sent without the session (`screens` feature): the anonymous usage statistics
        /// ([`crate::features::usage`], the web's `credentials: 'omit'`), which are tied to no one.
        #[cfg(feature = "screens")]
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        anonymous: bool,
        /// Sent to this server (its origin) instead of the session's, always without the session
        /// (`screens` feature): feedback goes to the server that takes it, whatever the app's
        /// ([`crate::features::feedback`]).
        #[cfg(feature = "screens")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        server: Option<String>,
    },
    /// Waits `ms` milliseconds, then answers [`Answer::Done`]: the pause between the tries of a
    /// file upload (`setTimeout` in `fetchTransport`). The core has no clock or timer of its own.
    /// A shell may answer earlier when it knows the connection is back (the upload then tries
    /// at once); it answers with the time ([`crate::Core::resolve_at`]), as for any request of
    /// the engine's, since the upload's next failure counts from it. A shell that can't wait
    /// answers [`Answer::Done`] at once: the upload's tries then follow each other without a
    /// pause, which is wrong against a server that is overloaded, not broken.
    Wait {
        /// How long, in ms.
        ms: u64,
    },
}

/// Bytes of a file piece on the boundary: the JSON carries a marker into the call's byte buffer
/// ([`ensydo_types::parts`]), and `Debug` shows only the length, never the content.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct Bytes(pub Vec<u8>);

impl std::fmt::Debug for Bytes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Bytes({} bytes)", self.0.len())
    }
}

impl Serialize for Bytes {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        ensydo_types::parts::bytes::serialize(&self.0, s)
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        ensydo_types::parts::bytes::deserialize(d).map(Self)
    }
}

/// The file transfers of the files flows (`crates/docs/core-pattern.md`, "Attachments"). The
/// core has no file system, network or threads, so the shell does all the I/O of a file as a
/// stream and the core holds one bounded piece at a time (at most 1 MiB plus tags). The shell
/// runs each op off the main thread and off the core's thread, and answers when it's done.
///
/// `file` is an opaque name in one namespace the shell maps to its storage: a source it handed
/// in with an event (a picked document's handle), a temporary the core names from the event's
/// `transfer`, always `"<transfer>.sealed"` or `"<transfer>.plain"`, or a sealed copy the
/// shell keeps for an attachment ([`TransferOp::Keep`]), `"<attachment id>.kept"`, or, in local
/// mode, the stored attachment itself (`TransferOp::Store`), `"<attachment id>.local"`. Bytes that were
/// pushed or pulled by the network are the shell's to count: a progress bar of the network
/// transfer itself is the shell's, the core reports plaintext progress only
/// ([`crate::features::files::FilesOp::Progress`]). Its `Debug` hides [`TransferOp::Read`]'s
/// `file`, which may be the handle of a document the user picked.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TransferOp {
    /// Reads up to `len` bytes of `file` from `offset`. Answer: [`Answer::Chunk`]. The shell may
    /// return fewer bytes than `len` (a stream's short reads); only 0 bytes means the end of
    /// the file. The core buffers partial data until it has whole chunks.
    Read {
        /// The file.
        file: String,
        /// Where to start.
        offset: u64,
        /// The most to read.
        len: u32,
    },
    /// Appends `bytes` to `file`, creating it on the first append. Answer: [`Answer::Done`].
    Append {
        /// The file.
        file: String,
        /// The bytes.
        bytes: Bytes,
    },
    /// Sends `file` as the request body, streamed with its content length, to the API `path`
    /// (as [`ServerOp::Fetch`] would send a body in memory). Answer: [`Answer::Response`],
    /// [`Answer::Failed`] when there was no answer, or [`Answer::FileFailed`] when `file`
    /// couldn't be read (a network error is tried again, a file's isn't); the shell reports the
    /// network progress.
    Upload {
        /// The file.
        file: String,
        /// The method.
        method: Method,
        /// The path under the API's base.
        path: String,
        /// The headers, `[name, value]`.
        headers: Vec<(String, String)>,
    },
    /// Requests the API `path` and streams a 2xx answer's body into `file` (replacing it).
    /// Answer: [`Answer::Response`]: for a 2xx the `body` is empty and the file holds the
    /// bytes; otherwise `body` is the error body and nothing is written. [`Answer::Failed`]
    /// when there was no answer or it broke off (a partly written file is the core's to
    /// discard), [`Answer::FileFailed`] when `file` couldn't be written (a full disk).
    Download {
        /// The path under the API's base.
        path: String,
        /// The headers, `[name, value]`.
        headers: Vec<(String, String)>,
        /// The file to write.
        file: String,
    },
    /// Deletes `file`; an unknown one is fine. Answer: [`Answer::Done`].
    Discard {
        /// The file.
        file: String,
    },
    /// Moves the sealed temporary `file` into the shell's cache of this device's sealed copies,
    /// as `"<id>.kept"` (replacing one kept under that name), so that what the server loses
    /// can go up again from it (`restoreFiles`; the web's `files` table). It's a cache: the
    /// shell may drop the file at once when it has no room and evict kept ones whenever it
    /// needs the space (least recently used first); a kept file it no longer has answers
    /// [`Answer::FileFailed`] to an upload. Answer: [`Answer::Done`], also when nothing was
    /// kept.
    Keep {
        /// The temporary.
        file: String,
        /// The attachment it is the sealed copy of.
        id: String,
    },
    /// Moves `file` to `to`, replacing it: on a profile without a server (local mode), a sealed
    /// temporary into this device's store of attachments, `"<attachment id>.local"`, the only
    /// copy (the web's `localFiles`). Unlike [`TransferOp::Keep`]'s cache, the shell keeps it
    /// until it's discarded, out of any cache. Answer: [`Answer::Done`], else
    /// [`Answer::Failed`].
    #[cfg(feature = "screens")]
    Store {
        /// The temporary.
        file: String,
        /// The stored file's name.
        to: String,
    },
    /// Copies `file` to `to`, replacing it (a stored file of local mode for a task's copy).
    /// Answer: [`Answer::Done`], else [`Answer::Failed`].
    #[cfg(feature = "screens")]
    Copy {
        /// The file.
        file: String,
        /// The copy's name.
        to: String,
    },
}

impl std::fmt::Debug for TransferOp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Read { offset, len, .. } => f
                .debug_struct("Read")
                .field("file", &"..")
                .field("offset", offset)
                .field("len", len)
                .finish(),
            Self::Append { file, bytes } => f
                .debug_struct("Append")
                .field("file", file)
                .field("bytes", bytes)
                .finish(),
            Self::Upload {
                file,
                method,
                path,
                headers,
            } => f
                .debug_struct("Upload")
                .field("file", file)
                .field("method", method)
                .field("path", path)
                .field("headers", headers)
                .finish(),
            Self::Download {
                path,
                headers,
                file,
            } => f
                .debug_struct("Download")
                .field("path", path)
                .field("headers", headers)
                .field("file", file)
                .finish(),
            Self::Discard { file } => f.debug_struct("Discard").field("file", file).finish(),
            Self::Keep { file, id } => f
                .debug_struct("Keep")
                .field("file", file)
                .field("id", id)
                .finish(),
            #[cfg(feature = "screens")]
            Self::Store { file, to } => f
                .debug_struct("Store")
                .field("file", file)
                .field("to", to)
                .finish(),
            #[cfg(feature = "screens")]
            Self::Copy { file, to } => f
                .debug_struct("Copy")
                .field("file", file)
                .field("to", to)
                .finish(),
        }
    }
}

/// The heavy computations a flow hands to the shell, so the core's one thread never waits for
/// them: pure functions of their input, run by [`crate::compute`]. Their `Debug` shows no
/// password.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ComputeOp {
    /// A login password's keys: `deriveAllLoginKeys(email, password, params)`, or with `fresh`
    /// `newLoginKeys(email, password, DEFAULT_KDF)` (a new password's keys, stepping the memory
    /// down as far as the device allows; `params` is then not read). Answer:
    /// [`Computed::LoginKeys`] or [`Computed::Failed`].
    LoginKeys {
        /// The account's email.
        email: String,
        /// The login password.
        password: Sensitive,
        /// What the keys are derived with (and which labels the old keys use).
        params: LoginParams,
        /// New keys on the default parameters instead of `params`.
        fresh: bool,
    },
}

/// What [`ComputeOp::LoginKeys`] came to: `AllLoginKeys` of the kernel's `legacy_labels`, or why
/// not. Its `Debug` shows no key material.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "computed",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Computed {
    /// The keys.
    LoginKeys {
        /// With Ensydo's labels.
        now: KeyPair,
        /// What was run (a `fresh` request may have stepped down).
        kdf: KdfParams,
        /// With todo's labels, for the account's `labels` 1 only.
        old: Option<KeyPair>,
    },
    /// The derivation failed: a code as the account flows' failures have (`kdf_memory`,
    /// `failed`).
    Failed {
        /// The code.
        code: String,
        /// What went wrong, for developers (never content or keys).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

/// The two keys of a login password (`LoginKeyPair`): written out as they are, since the shell
/// hands them back to the core; never in `Debug`, and wiped when dropped.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyPair {
    /// Goes to the server instead of the password (base64).
    pub auth_key: Sensitive,
    /// Seals the master key; stays on the device (base64 here).
    pub wrap_key: SecretKey,
}

impl std::fmt::Debug for KeyPair {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KeyPair { .. }")
    }
}

/// A 32-byte key as base64 on the wire; wiped when dropped, never in `Debug`.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretKey(pub ensydo_kernel::sodium::Key);

impl std::fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretKey(..)")
    }
}

impl Serialize for SecretKey {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let text = zeroize::Zeroizing::new(Base64::encode_string(self.0.as_slice()));
        s.serialize_str(&text)
    }
}

impl<'de> Deserialize<'de> for SecretKey {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = zeroize::Zeroizing::new(String::deserialize(d)?);
        let mut key = zeroize::Zeroizing::new([0_u8; 32]);
        // `decode` fills only as much as the text holds: a shorter key must not pass as one
        // padded with zeros.
        let decoded = Base64::decode(text.as_str(), key.as_mut_slice())
            .map_err(|_| serde::de::Error::custom("a key is 32 bytes of base64"))?
            .len();
        if decoded != 32 {
            return Err(serde::de::Error::custom("a key is 32 bytes of base64"));
        }
        Ok(Self(key))
    }
}

/// One row of [`StorageOp::PutIfUnchanged`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutRow {
    /// The `rev` the core read; the row is written only while it's still that.
    pub base_rev: u64,
    /// The `seq` the core read; likewise.
    pub base_seq: u64,
    /// The `seq` of the pending copy the core read (none without one, and left out then);
    /// likewise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_pending_seq: Option<u64>,
    /// The pushes noted with the record the core read (`LocalRecord::sent`; left out when there
    /// are none); likewise.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub base_sent: Vec<String>,
    /// What to write.
    pub record: LocalRecord,
}

impl PutRow {
    /// Makes the row that writes a record over `read`, what the core read (`None`: nothing there).
    pub fn over(read: Option<&LocalRecord>) -> impl FnOnce(LocalRecord) -> Self + use<> {
        let base_rev = read.map_or(0, |r| r.rev);
        let base_seq = read.map_or(0, |r| r.seq);
        let base_pending_seq = read.and_then(|r| r.pending.as_ref()).map(|p| p.seq);
        let sent = read.into_iter().flat_map(|r| &r.sent);
        let base_sent = sent.map(|s| s.push.clone()).collect();
        move |record| Self {
            base_rev,
            base_seq,
            base_pending_seq,
            base_sent,
            record,
        }
    }

    /// Whether `stored`, what's there now, is still what the core read.
    pub fn unmoved(&self, stored: Option<&LocalRecord>) -> bool {
        let sent = stored.into_iter().flat_map(|s| &s.sent).map(|s| &s.push);
        stored.map_or(0, |s| s.rev) == self.base_rev
            && stored.map_or(0, |s| s.seq) == self.base_seq
            && stored.and_then(|s| s.pending.as_ref()).map(|p| p.seq) == self.base_pending_seq
            && sent.eq(&self.base_sent)
    }
}

/// Sync-loop notifications, and the engine's `beforeMerge`, which the shell answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SyncOp {
    /// The engine's `beforeMerge`: asked with an id (unlike the rest) before what a pull brought
    /// is merged, and between the steps of a big page's merge, when the engine was opened with
    /// `beforeMerge`. The shell answers [`Answer::Done`] once the app is ready for the merge
    /// (it isn't busy drawing or typing), or [`Answer::Failed`], which fails the sync.
    BeforeMerge {
        /// How long this merge waited already, in ms.
        held_ms: i64,
    },
    /// Records are dirty: push soon (the web's debounced `sync-triggers.svelte.ts`).
    PushSoon,
    /// The engine's `onStatus`: `"idle"`, `"syncing"` or `"error"`, with the error's message.
    Status {
        /// The status.
        status: String,
        /// The error, for `"error"`.
        error: Option<String>,
        /// The server's `error` when it refused the sync (`HttpError.code`: `storage_full`,
        /// `too_many_lists`, `too_many_writes`, `update` for HTTP 426, …); left out otherwise.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
    /// The engine's `onReceived`: the records a sync brought in (ids only); also what the daily
    /// clean-up deleted for good ([`crate::features::history::Event::CleanUp`]).
    Received {
        /// Their ids.
        ids: Vec<String>,
    },
    /// The engine's `onPaused`: lists whose owner's plan doesn't sync.
    Paused {
        /// The spaces.
        spaces: Vec<String>,
    },
    /// The engine's `onFull`: lists past their owner's record quota.
    Full {
        /// The spaces.
        spaces: Vec<String>,
    },
    /// This device's first sync (the web's `firstSync`): the engine opened with nothing pulled yet
    /// (a sign-in on a new device), so the screens stay empty until it brings the account in, and
    /// the shell says so in their place (`sync.first-sync`). Told at the engine's first sync
    /// (`on`, nothing pulled yet; never at open: a local profile never syncs), after each page it pulls (`pulled`: the records so far, the web's
    /// `app.pulled`), and once it's through (`on: false`): a sync that worked, or one whose pull
    /// did and only its push failed (`pulledAll`). Never for a device that has synced before.
    FirstSync {
        /// Still on its way.
        on: bool,
        /// Records pulled so far.
        pulled: u64,
    },
    /// A sync that got through left lists out because their owner's account is at the server's
    /// storage limit (the engine's `onFull`, the web's `storageFullNotice`): `storage_full` when
    /// one of them is the user's own (or not listed by the server yet: made here), else
    /// `shared_storage_full` (a shared list's owner). Else, when the server refused single
    /// changes (the engine's `onRefused`): `changes_refused`. Told after its `idle` status, for
    /// the shells' limit notice; nothing when nothing was left out.
    LeftOut {
        /// Which limit, as [`SyncOp::Status`]'s `code` names a refusal's.
        code: String,
    },
    /// The engine's `console.warn` (never content or keys).
    Warn {
        /// The message.
        message: String,
    },
    /// An import ([`crate::features::import`], `screens` feature) made another task: `count` of
    /// the `total` it brings in (the web's `importProgress`), for the bar on its page.
    #[cfg(feature = "screens")]
    ImportProgress {
        /// Tasks made so far.
        count: usize,
        /// Tasks in all.
        total: usize,
    },
    /// A call into the engine ([`crate::features::sync::Event`]) finished.
    Done {
        /// Which.
        call: crate::features::sync::Call,
        /// Its error's message, if it failed.
        error: Option<String>,
    },
}

/// The shell's answer to a [`Request`] with an id: what its effect gave, or that it failed. Its
/// `Debug` hides a meta value, as [`StorageOp`]'s does.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "answer",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Answer {
    /// To [`StorageOp::BySpace`]: the records, in the store's order.
    Records {
        /// The records.
        records: Vec<LocalRecord>,
    },
    /// To [`StorageOp::GetMany`]: one entry per id asked, `None` when missing.
    Many {
        /// The records.
        records: Vec<Option<LocalRecord>>,
    },
    /// To [`StorageOp::Versions`].
    Versions {
        /// Each record's id, `rev` and `seq`.
        versions: Vec<(String, u64, u64)>,
    },
    /// To [`StorageOp::PutIfUnchanged`]: the ids whose `rev` or `seq` had moved. Empty: every row was written;
    /// otherwise none was.
    Put {
        /// The ids that conflicted.
        conflicts: Vec<String>,
    },
    /// To [`StorageOp::GetMeta`]: the value, `None` when missing.
    Meta {
        /// The value.
        value: Option<String>,
    },
    /// To a write that returns nothing ([`StorageOp::SetMeta`], `Remove`, `Clear`), and to
    /// [`SyncOp::BeforeMerge`], [`ServerOp::Wait`], and [`TransferOp::Append`] and `Discard`.
    Done,
    /// To [`StorageOp::RemoveUnchanged`]: the ids that had changed and stay.
    Ids {
        /// The ids.
        ids: Vec<String>,
    },
    /// To [`TransferOp::Read`]: the bytes read: possibly fewer than asked, none at the end of the file.
    Chunk {
        /// The bytes (never in `Debug`).
        bytes: Bytes,
    },
    /// To [`ServerOp::Fetch`], [`TransferOp::Upload`] and [`TransferOp::Download`]: the server's
    /// answer, whatever its status; the core reads it.
    Response {
        /// The HTTP status.
        status: u16,
        /// The body.
        #[serde(with = "ensydo_types::parts::bytes")]
        body: Vec<u8>,
    },
    /// To [`ComputeOp`]: what it computed.
    Computed(Computed),
    /// To [`StorageOp::Calendars`]: the calendar files kept.
    Calendars {
        /// One per calendar id.
        calendars: Vec<CachedCalendar>,
    },
    /// To a calendar's fetch: the host answered 200 (the file) or 304 (unchanged since the
    /// validators sent; the body is empty).
    Fetched {
        /// 200 or 304.
        status: u16,
        /// The answer's `ETag`.
        etag: Option<String>,
        /// The answer's `Last-Modified`.
        last_modified: Option<String>,
        /// The ICS file as UTF-8, decompressed.
        #[serde(with = "ensydo_types::parts::bytes")]
        body: Vec<u8>,
    },
    /// To a calendar's fetch: it failed, with `calendar-fetch.ts`' code (`invalid_url`,
    /// `unreachable`, `timeout`, `too_large`, `too_many_redirects`, `upstream`).
    FetchFailed {
        /// The code.
        error: String,
        /// The host's status, with `upstream`.
        upstream_status: Option<u16>,
    },
    /// To a [`TransferOp::Upload`] or [`TransferOp::Download`]: the file on this device
    /// couldn't be read or written, so trying the network again won't help (unlike
    /// [`Answer::Failed`], no answer from the network). The message is for developers.
    FileFailed {
        /// What went wrong.
        message: String,
    },
    /// To [`Effect::Passkey`]: the authenticator's answer, WebAuthn's JSON
    /// (`RegistrationResponseJSON`, `AuthenticationResponseJSON`) with its PRF results (base64url)
    /// in `clientExtensionResults`. Never in `Debug`.
    #[cfg(feature = "screens")]
    Passkey {
        /// It.
        response: Sensitive,
    },
    /// To [`Effect::Passkey`]: no answer: `cancelled` (the user closed the sheet), `none` (no
    /// passkey or provider here), `exists` (this provider has one for the account), `failed`.
    #[cfg(feature = "screens")]
    PasskeyFailed {
        /// Why.
        code: String,
    },
    /// The shell couldn't carry the effect out (quota, a closed database, offline…). The message
    /// is for developers; the view shows it as [`ViewError::Shell`].
    Failed {
        /// What went wrong.
        message: String,
    },
}

impl std::fmt::Debug for Answer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Records { records } => {
                f.debug_struct("Records").field("records", records).finish()
            }
            Self::Many { records } => f.debug_struct("Many").field("records", records).finish(),
            Self::Versions { versions } => f
                .debug_struct("Versions")
                .field("versions", versions)
                .finish(),
            Self::Put { conflicts } => f.debug_struct("Put").field("conflicts", conflicts).finish(),
            Self::Meta { value } => f
                .debug_struct("Meta")
                .field("value", &value.as_ref().map(|_| Hidden))
                .finish(),
            Self::Done => f.write_str("Done"),
            Self::Ids { ids } => f.debug_struct("Ids").field("ids", ids).finish(),
            Self::Chunk { bytes } => f.debug_struct("Chunk").field("bytes", bytes).finish(),
            Self::Response { status, body } => f
                .debug_struct("Response")
                .field("status", status)
                .field("body", body)
                .finish(),
            Self::Computed(v) => f.debug_tuple("Computed").field(v).finish(),
            Self::Calendars { calendars } => f
                .debug_struct("Calendars")
                .field("calendars", calendars)
                .finish(),
            Self::Fetched {
                status,
                etag,
                last_modified,
                body,
            } => f
                .debug_struct("Fetched")
                .field("status", status)
                .field("etag", etag)
                .field("last_modified", last_modified)
                .field("body", body)
                .finish(),
            Self::FetchFailed {
                error,
                upstream_status,
            } => f
                .debug_struct("FetchFailed")
                .field("error", error)
                .field("upstream_status", upstream_status)
                .finish(),
            Self::FileFailed { message } => f
                .debug_struct("FileFailed")
                .field("message", message)
                .finish(),
            #[cfg(feature = "screens")]
            Self::Passkey { response } => f
                .debug_struct("Passkey")
                .field("response", response)
                .finish(),
            #[cfg(feature = "screens")]
            Self::PasskeyFailed { code } => {
                f.debug_struct("PasskeyFailed").field("code", code).finish()
            }
            Self::Failed { message } => f.debug_struct("Failed").field("message", message).finish(),
        }
    }
}

/// What the shell draws.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// The open list, if any.
    pub space_id: Option<String>,
    /// Its tasks, in their `order`.
    pub items: Vec<ViewItem>,
    /// The open list's records are being read.
    pub loading: bool,
    /// The last error, for a toast; the shell words it in the user's language.
    pub error: Option<ViewError>,
}

/// An error the view shows, as a code with its values, so the shell can translate it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "code",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ViewError {
    /// The task to complete isn't in local storage.
    NotStored {
        /// Its id.
        id: String,
    },
    /// The task changed under every try to complete it.
    KeptChanging {
        /// Its id.
        id: String,
    },
    /// The shell couldn't carry an effect out ([`Answer::Failed`]), or answered one with the
    /// wrong kind of answer.
    Shell {
        /// The shell's message (for developers; not translated).
        message: String,
    },
}

/// A task of [`View`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewItem {
    /// The record id.
    pub id: String,
    /// Its title.
    pub title: String,
    /// Completed.
    pub done: bool,
}

/// A mistake of the shell's: what [`crate::Core::resolve`] refuses. Failures of the world
/// (a missing record, a full disk) aren't these: they end in [`View::error`].
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize, Deserialize)]
#[serde(
    tag = "error",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CoreError {
    /// No open request has this id: answered twice, or never asked.
    #[error("no open request {id}")]
    UnknownRequest {
        /// The id.
        id: RequestId,
    },
    /// The answer doesn't fit what the request asked for. The flow that asked is dropped.
    #[error("request {id} got the wrong kind of answer")]
    WrongAnswer {
        /// The id.
        id: RequestId,
    },
}
