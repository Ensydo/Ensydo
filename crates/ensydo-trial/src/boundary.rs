//! What crosses between core and shell, the same for both cores: events in, effect requests out,
//! outputs back, the view model. Everything is serde, tagged so a TS or Kotlin shell can switch
//! on one field (`event`, `effect`, `op`, `output`).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A record as a client keeps it locally, in the JSON shape the TS `StorageAdapter` reads and
/// writes, so a shell can hand rows over as they are.
///
/// `packages/core/src/sync/storage.ts` `LocalRecord`. The payload and the sync bookkeeping stay
/// JSON values here: the trial only edits an item's `completedAt` (typed payloads are
/// `ensydo-types`' job).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    /// The record's ID, unique across spaces.
    pub id: String,
    /// The space (list) it belongs to.
    pub space_id: String,
    /// The key it's encrypted with on the server.
    pub key_id: String,
    /// The decrypted, merged payload; `null` until it could be decrypted.
    pub payload: Option<Value>,
    /// The `seq` of the last server version merged in (sent as `base_seq`).
    pub seq: u64,
    /// Has local changes the server doesn't have yet.
    pub dirty: bool,
    /// Bumped on every local change: what the compare-and-set of [`StorageOp::PutIfRev`] checks.
    pub rev: u64,
    /// The last synced version, as three-way text merges need it.
    pub synced: Option<Value>,
    /// A server version that couldn't be merged yet. Opaque here: its `ciphertext` is bytes,
    /// which JSON can't carry, so the shell keeps its own copy and never takes this one back
    /// (`rust-trial.test.ts` `answer`). The kernel port gives bytes a real encoding.
    pub pending: Option<Value>,
}

/// What the shell tells the core.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Show the items of a list (a space).
    Open {
        /// The list's space ID.
        space_id: String,
    },
    /// The user completed a task. The clock is an input (crates/AGENTS.md), so the shell passes
    /// the time and the field's fresh HLC stamp.
    Complete {
        /// The item's record ID.
        id: String,
        /// The completion time, ISO 8601 (`new Date().toISOString()`).
        now: String,
        /// The HLC timestamp for the changed field (`engine.editClock()`).
        stamp: String,
    },
}

/// A request from the core for the shell to do something. `id` is set when the core waits for
/// an answer ([`crate::TrialCore::resolve`]); notifications (render, sync) have none. The shell
/// answers every request with an id, a stale one too: the core drops what's no longer wanted,
/// and an unanswered one stays waiting (and the view loading).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    /// The id to answer with, or `None` for a notification.
    pub id: Option<u32>,
    /// What to do.
    pub effect: Effect,
}

/// The effects of the slice.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "effect", rename_all = "camelCase")]
pub enum Effect {
    /// Read or write local storage; answered with [`Output`].
    Storage(StorageOp),
    /// Tell the sync loop there's something to do; not answered.
    Sync(SyncOp),
    /// The view model changed: read [`crate::TrialCore::view`]; not answered.
    Render,
}

/// The storage operations of the slice: the async boundary that replaces awaiting
/// `StorageAdapter` (`packages/core/src/sync/storage.ts`). The shell runs each against its store
/// (Dexie on the web, SQLite on native) and answers with the matching [`StorageOutput`].
///
/// `modify(ids, fn)` can't cross as it is: `fn` is a closure, and an IndexedDB transaction
/// can't stay open across a round trip to the core. It becomes read ([`StorageOp::GetMany`]),
/// compute in the core, then [`StorageOp::PutIfRev`], a compare-and-set on `rev` that the shell
/// runs as one transaction; a conflict means the core reads again.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum StorageOp {
    /// Every record of a space (`StorageAdapter.bySpace`). Answer: [`StorageOutput::Records`].
    BySpace {
        /// The space.
        space_id: String,
    },
    /// The records with these IDs, in order, missing ones as `null` (`StorageAdapter.getMany`).
    /// Answer: [`StorageOutput::Many`].
    GetMany {
        /// The record IDs.
        ids: Vec<String>,
    },
    /// Writes every row whose stored `rev` (0 when missing) is still its `baseRev`, all or none,
    /// in one transaction (`StorageAdapter.modify`, compare-and-set). Answer:
    /// [`StorageOutput::Put`], with the IDs whose `rev` moved; nothing is written then.
    PutIfRev {
        /// The rows to write.
        rows: Vec<PutRow>,
    },
}

/// One row of [`StorageOp::PutIfRev`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutRow {
    /// The `rev` the core read; the write happens only if it's still that.
    pub base_rev: u64,
    /// The record to write.
    pub record: Record,
}

/// What the shell answers a [`StorageOp`] with.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "output", rename_all = "camelCase")]
pub enum StorageOutput {
    /// Answer to [`StorageOp::BySpace`].
    Records {
        /// The records, in the store's order.
        records: Vec<Record>,
    },
    /// Answer to [`StorageOp::GetMany`]: one entry per ID asked, `null` when missing.
    Many {
        /// The records.
        records: Vec<Option<Record>>,
    },
    /// Answer to [`StorageOp::PutIfRev`].
    Put {
        /// The IDs whose `rev` had moved; empty when everything was written.
        conflicts: Vec<String>,
    },
    /// The store failed (quota, a closed database...). The message is for the view.
    Failed {
        /// What went wrong.
        message: String,
    },
}

/// What the shell answers with. Only storage is answered in this slice.
pub type Output = StorageOutput;

/// Sync-loop notifications.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum SyncOp {
    /// Records are dirty: push soon (the web's debounced `sync-triggers.svelte.ts`).
    PushSoon,
}

/// What the shell shows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewModel {
    /// The open list, if any.
    pub space_id: Option<String>,
    /// Its items, in `order`.
    pub items: Vec<ViewItem>,
    /// Waiting for storage.
    pub loading: bool,
    /// The last error, for a toast.
    pub error: Option<String>,
}

/// One item of [`ViewModel`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewItem {
    /// The record ID.
    pub id: String,
    /// The title.
    pub title: String,
    /// Completed.
    pub done: bool,
}
