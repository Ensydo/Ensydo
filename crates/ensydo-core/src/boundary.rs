//! What crosses between the core and a shell besides events: effect requests, answers, the view
//! and the shell's mistakes (`crates/docs/core-pattern.md`, "The boundary"). Plain values with
//! serde derives; the binding crates choose the encoding.

use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};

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
    /// An account flow's notification ([`crate::features::account`]).
    Account(crate::features::account::AccountOp),
    /// A sharing flow's notification ([`crate::features::sharing`]).
    Sharing(crate::features::sharing::SharingOp),
    /// The view changed: read [`crate::Core::view`]. A notification, at most one per call and
    /// always the last request.
    Render,
}

/// The storage effects: `packages/core/src/sync/storage.ts` `StorageAdapter`'s methods as
/// requests, each run by the shell in one transaction of its store. An op is added with the
/// first feature that needs it (the full mapping: `crates/docs/core-pattern.md`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
    /// Writes every row whose stored `rev`, `seq` (0 when missing) and pending copy's `seq` (none
    /// when missing) are still its `base_rev`, `base_seq` and `base_pending_seq`, all rows or
    /// none, in one transaction: `modify` as a compare-and-set. All three, because the sync engine
    /// changes a record without bumping `rev` (a push acknowledged, a server version merged into a
    /// clean record: `seq` moves) and keeps a server version it can't read yet as `pending`
    /// without touching either (only the pending copy moves). Answer: [`Answer::Put`].
    PutIfUnchanged {
        /// The rows.
        rows: Vec<PutRow>,
    },
    // The rest are the sync engine's (`features::sync`), one per `StorageAdapter` method.
    /// Every record (`all`). Answer: [`Answer::Records`].
    All,
    /// Every list's own record (`listRecords`). Answer: [`Answer::Records`].
    ListRecords,
    /// Items whose parent, and comments whose task, is one of `parents` (`childrenOf`). Answer:
    /// [`Answer::Records`].
    ChildrenOf {
        /// The parents' ids.
        parents: Vec<String>,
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
    /// Deletes every record and meta value (`clear`). Answer: [`Answer::Done`].
    Clear,
}

impl StorageOp {
    /// Whether the op only reads (`GetMany`, `All`, `BySpace`, `ListRecords`, `ChildrenOf`,
    /// `Dirty`, `Pending`, `GetMeta`): a shell may answer it on a second connection.
    #[must_use]
    pub const fn is_read(&self) -> bool {
        match self {
            Self::BySpace { .. }
            | Self::GetMany { .. }
            | Self::All
            | Self::ListRecords
            | Self::ChildrenOf { .. }
            | Self::Dirty
            | Self::Pending
            | Self::GetMeta { .. } => true,
            Self::PutIfUnchanged { .. }
            | Self::Remove { .. }
            | Self::RemoveUnchanged { .. }
            | Self::SetMeta { .. }
            | Self::SetMetaIf { .. }
            | Self::Clear => false,
        }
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

/// The server calls of `packages/core/src/sync/transport.ts`, as HTTP requests the core builds
/// (`fetchTransport`'s, from `ensydo_kernel::sync::transport`): the shell only sends them.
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
    },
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
    /// What to write.
    pub record: LocalRecord,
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
    },
    /// The engine's `onReceived`: the records a sync brought in (ids only).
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
    /// The engine's `console.warn` (never content or keys).
    Warn {
        /// The message.
        message: String,
    },
    /// A call into the engine ([`crate::features::sync::Event`]) finished.
    Done {
        /// Which.
        call: crate::features::sync::Call,
        /// Its error's message, if it failed.
        error: Option<String>,
    },
}

/// The shell's answer to a [`Request`] with an id: what its effect gave, or that it failed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
    /// [`SyncOp::BeforeMerge`].
    Done,
    /// To [`StorageOp::RemoveUnchanged`]: the ids that had changed and stay.
    Ids {
        /// The ids.
        ids: Vec<String>,
    },
    /// To [`ServerOp::Fetch`]: the server's answer, whatever its status; the core reads it.
    Response {
        /// The HTTP status.
        status: u16,
        /// The body.
        #[serde(with = "ensydo_types::parts::bytes")]
        body: Vec<u8>,
    },
    /// The shell couldn't carry the effect out (quota, a closed database, offline…). The message
    /// is for developers; the view shows it as [`ViewError::Shell`].
    Failed {
        /// What went wrong.
        message: String,
    },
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
