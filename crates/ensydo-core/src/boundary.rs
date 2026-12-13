//! What crosses between the core and a shell besides events: effect requests, answers, the view
//! and the shell's mistakes (`crates/docs/core-pattern.md`, "The boundary"). Plain values with
//! serde derives; the binding crates choose the encoding.

use ensydo_kernel::sync::storage::LocalRecord;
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
    /// Writes every row whose stored `rev` and `seq` (0 when missing) are still its `base_rev` and
    /// `base_seq`, all rows or none, in one transaction: `modify` as a compare-and-set. Both,
    /// because the sync engine changes a record without bumping `rev` (a push acknowledged, a
    /// server version merged into a clean record), but then always changes `seq`. Answer:
    /// [`Answer::Put`].
    PutIfUnchanged {
        /// The rows.
        rows: Vec<PutRow>,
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
    /// What to write.
    pub record: LocalRecord,
}

/// Sync-loop notifications.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum SyncOp {
    /// Records are dirty: push soon (the web's debounced `sync-triggers.svelte.ts`).
    PushSoon,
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
