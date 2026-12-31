//! Port of the TS core's `sync/storage.ts`: a record as a device keeps it ([`LocalRecord`])
//! and what the engine asks of local storage ([`StorageAdapter`]). The storage itself is the
//! shell's (IndexedDB, SQLite, the tests' `MemoryStorage`); this is the interface and the pure
//! helpers. Tested by `sync/storage.test.ts` and `sync/engine.test.ts` on the WASM shim.

use ensydo_types::protocol::ServerRecord;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::js::canonical_json;
use crate::merge::{MergeError, Obj, normalize};

/// `LocalRecord`: a record as a client keeps it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRecord {
    /// Unique across spaces: local storage is keyed by ID alone.
    pub id: String,
    /// The space it's in.
    pub space_id: String,
    /// `"master"` or `"<space id>:<version>"`.
    pub key_id: String,
    /// Decrypted, merged payload; `None` until it could be decrypted.
    pub payload: Option<Obj>,
    /// seq of the last server version merged in; 0 if never synced (sent as `base_seq`).
    pub seq: u64,
    /// Has local changes the server doesn't have yet.
    pub dirty: bool,
    /// Bumped on every local change.
    pub rev: u64,
    /// The last synced version, as far as three-way merges need it (`mergeBase`).
    pub synced: Option<Obj>,
    /// A server version that couldn't be merged yet, retried on every sync.
    pub pending: Option<ServerRecord>,
    /// What went out of its texts and sets since the last server version merged in, without an
    /// answer (`mergeBase` of each, oldest first): the server may have stored it, and then that's
    /// what the text here was written on (`SyncEngine::sent_base`). Written before the push, so it
    /// outlives the app; whatever sets `seq` or `synced` empties it. The server is asked which of
    /// their pushes it took with the next pull (`SyncEngine::take_pushed`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<Sent>,
}

/// A version of a record that went out in a push ([`LocalRecord::sent`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Sent {
    /// The push (`PushRequest.push_id`).
    pub push: String,
    /// `mergeBase` of what it sent.
    pub version: Obj,
}

/// What a storage call failed with (an exception from the shell's storage).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("storage: {0}")]
pub struct StorageError(pub String);

impl StorageError {
    /// What `modify` fails with when its callback returned [`Abort`] (the storage's own
    /// implementation may fail with the exception the abort threw instead).
    #[must_use]
    pub fn aborted() -> Self {
        Self("transaction aborted".to_owned())
    }
}

/// What a [`Modify`] callback returns to abort its transaction: TS's throw inside `modify`'s
/// `fn`. The callback keeps the reason itself; the storage stores nothing of the transaction and
/// fails the call ([`StorageError::aborted`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Abort;

/// `fn` of `modify`: the record as stored (or `None`) and its ID, to what to store (`Ok(None)`
/// leaves it as it is, removing is [`StorageAdapter::remove`]; `Err(Abort)` aborts the transaction). Called again when the shell retries
/// a transaction: the last call counts.
pub type Modify<'f> =
    &'f mut dyn FnMut(Option<LocalRecord>, &str) -> Result<Option<LocalRecord>, Abort>;

/// `StorageAdapter`: what the engine asks of local storage. Every read returns records through
/// [`with_start`].
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait StorageAdapter {
    /// `get`
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError>;
    /// `getMany`, in the order asked.
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError>;
    /// `all`
    async fn all(&self) -> Result<Vec<LocalRecord>, StorageError>;
    /// `bySpace`
    async fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>, StorageError>;
    /// `hotOf`: a space's records but those done long ago, comments and history, or more. The
    /// whole space unless the store tells them apart.
    async fn hot_of(&self, space_id: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.by_space(space_id).await
    }
    /// [`by_space`](Self::by_space) for something nobody waits for: in steps, when the store
    /// shares its thread with a page.
    async fn by_space_slowly(&self, space_id: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.by_space(space_id).await
    }
    /// `listRecords`: every list's own record.
    async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError>;
    /// `childrenOf`: items whose parent, and comments whose task, is one of `parents`.
    async fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>, StorageError>;
    /// The items tagged `tag` or a tag inside it, in any spelling, or more: the caller checks
    /// each one's tags. Every record unless the store keeps a tag index.
    async fn tagged(&self, _tag: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.all().await
    }
    /// The habitLogs of `habit` in space `space_id`, or more: the caller checks each record. The
    /// whole space unless the store keeps an index of them.
    async fn habit_logs(
        &self,
        space_id: &str,
        _habit: &str,
    ) -> Result<Vec<LocalRecord>, StorageError> {
        self.by_space(space_id).await
    }
    /// The records with a `deletedAt` or attachments, or more: the caller checks each one. What the
    /// daily clean-ups look at (`purge_expired`, `delete_removed_files`). Not one moment's picture:
    /// a store may read them in pages, so a caller looks again before it deletes. Every record
    /// unless the store picks them.
    async fn trashed_or_filed(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.all().await
    }
    /// `dirty`: records with local changes (and a payload).
    async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError>;
    /// `pending`: records with a server version waiting.
    async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError>;
    /// `modify`: all or nothing, like a transaction. When `f` returns `Err(Abort)` (TS's throw
    /// inside `fn`), nothing of this transaction is stored, `f` isn't called again for it, and
    /// this returns `Err` (e.g. [`StorageError::aborted`]).
    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError>;
    /// `modifyInSteps`, where the storage has it: `modify` in steps, `pause` between them, each
    /// step written in a transaction of its own. When `f` returns `Err(Abort)`, nothing of the
    /// step it's in is stored (steps written before stay, as in TS), no later step runs, and
    /// this returns `Some(Err(…))`; the same when `pause` fails. `None`: it hasn't (the engine
    /// calls `modify`).
    async fn modify_in_steps(
        &self,
        ids: &[String],
        f: Modify<'_>,
        steps: &mut impl Steps,
    ) -> Option<Result<(), StorageError>>;
    /// `remove`
    async fn remove(&self, ids: &[String]) -> Result<(), StorageError>;
    /// `removeUnchanged`: removes those still at the `rev` given; returns their IDs.
    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>, StorageError>;
    /// `getMeta`
    async fn get_meta(&self, key: &str) -> Result<Option<String>, StorageError>;
    /// `setMeta`
    async fn set_meta(&self, key: &str, value: &str) -> Result<(), StorageError>;
    /// `updateMeta`: `f` from the stored value to what to store (`None` leaves the value as it is).
    async fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<(), StorageError>;
    /// `clear`
    async fn clear(&self) -> Result<(), StorageError>;
}

/// The pause between `modifyInSteps`' steps (`pause`), the engine's.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait Steps {
    /// Waits before the next step.
    ///
    /// # Errors
    /// The pause threw (the engine's `beforeMerge`): no later step runs, and `modifyInSteps`
    /// fails with this.
    async fn pause(&mut self) -> Result<(), StorageError>;
}

/// `withStart`: an item's two names of its start date made one (`normalize`), a template's
/// tasks too; anything else as it is. Fixtures: `fixtures/storage.fixture.json`.
///
/// # Errors
/// A payload `normalize` refuses.
pub fn with_start(r: LocalRecord) -> Result<LocalRecord, MergeError> {
    let Some(p) = &r.payload else {
        return Ok(r);
    };
    let kind = p.get("type").and_then(Value::as_str);
    if kind == Some("item") {
        let fields = p.get("fields").and_then(Value::as_object);
        let ts = p.get("ts").and_then(Value::as_object);
        let of = |o: Option<&Obj>, k: &str| o.and_then(|o| o.get(k)).map(canonical_json);
        if of(fields, "start") == of(fields, "due") && of(ts, "start") == of(ts, "due") {
            return Ok(r);
        }
    } else if kind != Some("template") {
        return Ok(r);
    }
    let payload = normalize(p)?;
    Ok(LocalRecord {
        payload: Some(payload),
        ..r
    })
}

fn item_field<'r>(r: &'r LocalRecord, kind: &str, name: &str) -> Option<&'r str> {
    let p = r.payload.as_ref()?;
    if p.get("type").and_then(Value::as_str) != Some(kind) {
        return None;
    }
    p.get("fields")?.get(name)?.as_str()
}

/// `completedAtOf`: an item's `completedAt`, if a string.
/// Fixtures: `fixtures/storage.fixture.json`.
#[must_use]
pub fn completed_at_of(r: &LocalRecord) -> Option<&str> {
    item_field(r, "item", "completedAt")
}

/// `isCold`: an item completed before `cutoff` (compared as strings, as the indexes do).
/// Fixtures: `fixtures/storage.fixture.json`.
#[must_use]
pub fn is_cold(r: &LocalRecord, cutoff: &str) -> bool {
    completed_at_of(r).is_some_and(|at| crate::js::cmp_utf16(at, cutoff).is_lt())
}

/// `commentTaskOf`: the task a comment is on. Fixtures: `fixtures/storage.fixture.json`.
#[must_use]
pub fn comment_task_of(r: &LocalRecord) -> Option<&str> {
    item_field(r, "comment", "item")
}

/// `parentOf`: the parent task an item names. Fixtures: `fixtures/storage.fixture.json`.
#[must_use]
pub fn parent_of(r: &LocalRecord) -> Option<&str> {
    item_field(r, "item", "parent")
}
