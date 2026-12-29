//! The sync engine's three traits, implemented by the core (`crates/docs/core-pattern.md`,
//! "Hosting the sync engine", option (b)): every storage and server call becomes a request, and
//! its future waits for the answer the shell sends back.
//!
//! The futures and the core meet in a [`Bridge`]: a call files its request in the outbox under a
//! ticket, the core hands it to the shell with an id (its waiting state names the ticket), and
//! the answer comes back into the bridge under the same ticket, where the call picks it up the
//! next time the executor polls it.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll};

use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::open::{OpenJob, OpenResult};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Steps, StorageAdapter, StorageError, with_start,
};
use ensydo_kernel::sync::transport::{
    Body, FileRef, FileTransport, HttpRequest, Progress, Transport, TransportError, Upload,
    UploadStep, Uploads, copy_request, delete_request, forget_request, get_request, missing_answer,
    missing_request, pull_request, push_request, put_request, sent, sync_answer,
};
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use ensydo_types::wire::WireError;
use serde::{Deserialize, Serialize};

use super::random::Stream;
#[cfg(feature = "screens")]
use crate::boundary::TransferOp;
use crate::boundary::{Answer, Effect, PutRow, RevOf, ServerOp, StorageOp, SyncOp};
use crate::exec::{TaskId, yield_now};

/// A request's number inside the bridge, in the order the futures asked.
pub type Ticket = u64;

/// `MODIFY_PART`: records per part of `modifyInSteps`, each its own transaction (the web's
/// `storage.ts` has 100) and its own `Received` ([`HostStorage::modify_in_steps`]). 200, not
/// the web's 100: there a part is bounded by a frame of the page's main thread (sealing, and
/// IndexedDB copying the rows); here the store writes off the app's main thread, and what each
/// part costs is the screens reading it again and building their view again whole. 200 keeps a
/// full pulled page (2,000 records) at 10 rebuilds, and its first records show after a tenth of
/// it (`crates/docs/core-pattern.md`, "A big pull without stale screens").
pub const MODIFY_PART: usize = 200;

/// Tries of one compare-and-set (`modify`, `updateMeta`) before it gives up: each conflict means
/// something else wrote those rows in between, which a store settles within a try or two.
pub const MAX_TRIES: usize = 10;

/// What kind of answer a request takes. Kept in its waiting state, so a wrong kind is refused
/// before the engine sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Expects {
    /// [`Answer::Records`]
    Records,
    /// [`Answer::Many`]
    Many,
    /// [`Answer::Put`]
    Put,
    /// [`Answer::Meta`]
    Meta,
    /// [`Answer::Done`]
    Done,
    /// [`Answer::Ids`]
    Ids,
    /// [`Answer::Response`]
    Response,
    /// [`Answer::Computed`]
    Computed,
    /// [`Answer::Chunk`]
    Chunk,
    /// [`Answer::Response`] or [`Answer::FileFailed`]: a [`crate::TransferOp::Upload`] or
    /// [`crate::TransferOp::Download`], whose file the shell may fail to read or write
    Transfer,
    /// [`Answer::Passkey`] or [`Answer::PasskeyFailed`]
    #[cfg(feature = "screens")]
    Passkey,
}

impl Expects {
    /// Whether `answer` is one this request takes ([`Answer::Failed`] always is).
    #[must_use]
    pub fn fits(self, answer: &Answer) -> bool {
        #[cfg(feature = "screens")]
        if self == Self::Passkey {
            return matches!(
                answer,
                Answer::Passkey { .. } | Answer::PasskeyFailed { .. } | Answer::Failed { .. }
            );
        }
        matches!(
            (self, answer),
            (_, Answer::Failed { .. })
                | (Self::Records, Answer::Records { .. })
                | (Self::Many, Answer::Many { .. })
                | (Self::Put, Answer::Put { .. })
                | (Self::Meta, Answer::Meta { .. })
                | (Self::Done, Answer::Done)
                | (Self::Ids, Answer::Ids { .. })
                | (Self::Response | Self::Transfer, Answer::Response { .. })
                | (Self::Transfer, Answer::FileFailed { .. })
                | (Self::Computed, Answer::Computed(_))
                | (Self::Chunk, Answer::Chunk { .. })
        )
    }
}

/// What the futures leave for the core.
#[derive(Debug)]
pub enum Out {
    /// A request to send with an id.
    Ask {
        /// Its ticket.
        ticket: Ticket,
        /// The task that asked.
        task: TaskId,
        /// What to do.
        effect: Effect,
        /// The answer it takes.
        expects: Expects,
    },
    /// A notification.
    Tell(Effect),
}

/// Where the engine's futures and the core meet. Shared (`Rc`) by the three trait impls.
///
/// `Debug` shows counts only: the answers and requests hold decrypted records and meta values.
#[derive(Default)]
pub struct Bridge {
    /// The time the last event or answer carried (ms): the engine's `wall()`.
    pub now: Cell<i64>,
    /// The latest [`Bridge::now`] so far. An event may bring an old time (a reminder's Done,
    /// tapped while the app was closed): a write is stamped with that, but a record isn't from
    /// the future because of it.
    latest: Cell<i64>,
    /// The task being polled: what it asks is filed under it.
    pub task: Cell<TaskId>,
    next_ticket: Cell<Ticket>,
    /// Requests and notifications not handed to the core yet.
    pub outbox: RefCell<Vec<Out>>,
    /// Answers not picked up yet.
    answers: RefCell<BTreeMap<Ticket, Answer>>,
    /// Tickets whose future went away: their answers are dropped.
    dropped: RefCell<BTreeSet<Ticket>>,
    /// Records told as [`SyncOp::Received`] part by part in the current merge
    /// ([`HostStorage::modify_in_steps`]): its `onReceived` leaves them out.
    told: RefCell<BTreeSet<String>>,
    /// While this device's first sync is on ([`SyncOp::FirstSync`]): the records pulled so far.
    pub first_sync: Cell<Option<u64>>,
    /// Whether this engine's first [`SyncOp::FirstSync`] check ran: at its first sync, never at
    /// open (a local profile opens and never syncs, so it has no first sync to show).
    pub first_sync_checked: Cell<bool>,
    /// Whether this engine put this device on the user's list of their devices (or found it there),
    /// or is about to ([`super::Host::list_device`]).
    #[cfg(feature = "screens")]
    pub device_listed: Cell<bool>,
    /// The lists the last sync left out at their owner's storage limit (`onFull`), for
    /// [`SyncOp::LeftOut`].
    pub full: RefCell<Vec<String>>,
    /// The lists the last sync left out because their owner's plan doesn't sync (`onPaused`),
    /// for the plan's banners ([`crate::features::plan`]).
    #[cfg(feature = "screens")]
    pub paused: RefCell<Vec<String>>,
    /// How many changes the server refused by themselves as of the last sync (`onRefused`), for
    /// [`SyncOp::LeftOut`].
    pub refused: Cell<usize>,
    /// Tasks and comments a sync brought in, as they were before and after, for the screens'
    /// notices ([`crate::screens::notices`]); none from a device's first sync (catch-up).
    #[cfg(feature = "screens")]
    pub arrived: RefCell<Vec<Received>>,
    /// Whether this profile has no server (local mode, [`crate::features::files::Event::Local`]):
    /// its attachments' files are kept on this device, `"<id>.local"` ([`HostFiles`]).
    #[cfg(feature = "screens")]
    pub local: Cell<bool>,
}

impl fmt::Debug for Bridge {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Bridge")
            .field("now", &self.now.get())
            .field("task", &self.task.get())
            .field("outbox", &self.outbox.borrow().len())
            .field("answers", &self.answers.borrow().len())
            .field("dropped", &self.dropped.borrow().len())
            .field("told", &self.told.borrow().len())
            .finish_non_exhaustive()
    }
}

impl Bridge {
    /// The time an event or answer carried.
    pub fn set_now(&self, now: i64) {
        self.now.set(now);
        self.latest.set(self.latest.get().max(now));
    }

    /// Files an answer for its future.
    pub fn answer(&self, ticket: Ticket, answer: Answer) {
        if !self.dropped.borrow_mut().remove(&ticket) {
            self.answers.borrow_mut().insert(ticket, answer);
        }
    }

    /// A notification.
    pub fn tell(&self, effect: Effect) {
        self.outbox.borrow_mut().push(Out::Tell(effect));
    }

    /// Asks the shell for `effect`; resolves to its answer.
    pub(crate) fn ask(self: &Rc<Self>, effect: Effect, expects: Expects) -> Ask {
        Ask {
            bridge: Rc::clone(self),
            asking: Some((effect, expects)),
            ticket: None,
        }
    }
}

/// A request on its way: filed on the first poll, done once its answer is in.
pub(crate) struct Ask {
    bridge: Rc<Bridge>,
    asking: Option<(Effect, Expects)>,
    ticket: Option<Ticket>,
}

impl Future for Ask {
    type Output = Answer;
    fn poll(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Answer> {
        if let Some((effect, expects)) = self.asking.take() {
            let ticket = self.bridge.next_ticket.get() + 1;
            self.bridge.next_ticket.set(ticket);
            self.ticket = Some(ticket);
            self.bridge.outbox.borrow_mut().push(Out::Ask {
                ticket,
                task: self.bridge.task.get(),
                effect,
                expects,
            });
            // No waker kept: the core wakes the task that asked when the answer comes in.
            return Poll::Pending;
        }
        let answer = self
            .ticket
            .and_then(|t| self.bridge.answers.borrow_mut().remove(&t));
        match answer {
            Some(answer) => {
                self.ticket = None;
                Poll::Ready(answer)
            }
            None => Poll::Pending,
        }
    }
}

impl Drop for Ask {
    fn drop(&mut self) {
        if let Some(t) = self.ticket
            && self.bridge.answers.borrow_mut().remove(&t).is_none()
        {
            self.bridge.dropped.borrow_mut().insert(t);
        }
    }
}

/// What a storage call got instead of the answer it takes.
fn storage_error(answer: Answer) -> StorageError {
    match answer {
        Answer::Failed { message } => StorageError(message),
        _ => StorageError("the wrong kind of answer".to_owned()),
    }
}

/// `StorageAdapter` as requests ([`StorageOp`]): the shell's store answers each in one
/// transaction. Reads go through `withStart`, as every adapter's do.
#[derive(Debug)]
pub struct HostStorage {
    bridge: Rc<Bridge>,
    /// [`Self::close`] was called.
    closed: Cell<bool>,
}

impl HostStorage {
    /// The store over `bridge`.
    #[must_use]
    pub fn new(bridge: Rc<Bridge>) -> Self {
        Self {
            bridge,
            closed: Cell::new(false),
        }
    }

    /// Nothing is read or written through this one from now on: every call fails. A sign-out
    /// closes its engine's before it clears the store, as tasks still hold that engine (a sync
    /// waiting for the server's answer) and would write the account's data again.
    pub(crate) fn close(&self) {
        self.closed.set(true);
    }

    /// Whether [`Self::close`] was called: what a flow read before may not go out any more.
    #[cfg(feature = "screens")]
    pub(crate) fn is_closed(&self) -> bool {
        self.closed.get()
    }

    /// One request to the shell's store, unless this is closed.
    async fn ask(&self, op: StorageOp, expects: Expects) -> Answer {
        if self.closed.get() {
            return Answer::Failed {
                message: "the engine was stopped".to_owned(),
            };
        }
        self.bridge.ask(Effect::Storage(op), expects).await
    }

    async fn records(&self, op: StorageOp) -> Result<Vec<LocalRecord>, StorageError> {
        match self.ask(op, Expects::Records).await {
            Answer::Records { records } => records
                .into_iter()
                .map(|r| with_start(r).map_err(|e| StorageError(e.to_string())))
                .collect(),
            other => Err(storage_error(other)),
        }
    }

    async fn done(&self, op: StorageOp) -> Result<(), StorageError> {
        match self.ask(op, Expects::Done).await {
            Answer::Done => Ok(()),
            other => Err(storage_error(other)),
        }
    }

    /// `modify` as read, `f`, compare-and-set ([`StorageOp::PutIfUnchanged`]); on a conflict
    /// read again and call `f` again (the last call counts, as when a store retries a
    /// transaction). All rows or none.
    async fn modify_once(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
        for _ in 0..MAX_TRIES {
            let read = self.get_many(ids).await?;
            let mut rows = Vec::new();
            for (id, cur) in ids.iter().zip(read) {
                let (base_rev, base_seq) = cur.as_ref().map_or((0, 0), |c| (c.rev, c.seq));
                let base_pending_seq = pending_seq(cur.as_ref());
                match f(cur, id) {
                    Ok(Some(record)) => rows.push(PutRow {
                        base_rev,
                        base_seq,
                        base_pending_seq,
                        record,
                    }),
                    Ok(None) => {}
                    Err(Abort) => return Err(StorageError::aborted()),
                }
            }
            if rows.is_empty() {
                return Ok(());
            }
            let put = StorageOp::PutIfUnchanged { rows };
            match self.ask(put, Expects::Put).await {
                Answer::Put { conflicts } if conflicts.is_empty() => return Ok(()),
                Answer::Put { .. } => {}
                other => return Err(storage_error(other)),
            }
        }
        Err(StorageError("records kept changing".to_owned()))
    }
}

/// The `seq` of a stored record's pending copy, for [`PutRow::base_pending_seq`].
fn pending_seq(cur: Option<&LocalRecord>) -> Option<u64> {
    cur.and_then(|c| c.pending.as_ref()).map(|p| p.seq)
}

impl StorageAdapter for HostStorage {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError> {
        Ok(self
            .get_many(&[id.to_owned()])
            .await?
            .into_iter()
            .next()
            .flatten())
    }
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError> {
        let op = StorageOp::GetMany { ids: ids.to_vec() };
        match self.ask(op, Expects::Many).await {
            Answer::Many { records } if records.len() == ids.len() => records
                .into_iter()
                .map(|r| {
                    r.map(with_start)
                        .transpose()
                        .map_err(|e| StorageError(e.to_string()))
                })
                .collect(),
            Answer::Many { .. } => Err(StorageError("one record per id asked".to_owned())),
            other => Err(storage_error(other)),
        }
    }
    async fn all(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::All).await
    }
    async fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::BySpace {
            space_id: space_id.to_owned(),
        })
        .await
    }
    async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::ListRecords).await
    }
    async fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::ChildrenOf {
            parents: parents.to_vec(),
        })
        .await
    }
    async fn tagged(&self, tag: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::Tagged {
            tag: tag.to_owned(),
        })
        .await
    }
    async fn habit_logs(
        &self,
        space_id: &str,
        habit: &str,
    ) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::HabitLogs {
            space_id: space_id.to_owned(),
            habit: habit.to_owned(),
        })
        .await
    }
    async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::Dirty).await
    }
    async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records(StorageOp::Pending).await
    }
    /// A merge that isn't in steps starts here too: what an earlier one told part by part no
    /// longer counts ([`HostShell::on_received`]). (Another write meanwhile, while a merge in
    /// steps runs, makes that merge's end tell its records again: read twice, never missed.)
    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
        self.bridge.told.borrow_mut().clear();
        self.modify_once(ids, f).await
    }
    /// The web's `modifyInSteps`: parts of [`MODIFY_PART`], each its own compare-and-set, with
    /// `pause` between them. A part that fails ends it; the parts before stay written.
    ///
    /// Each part written tells [`SyncOp::Received`] with the records whose payload it changed
    /// (one there now that differs from the one stored before), so the screens read the part
    /// again while the next is merged. TS tells `onReceived` once, after the last part (the
    /// web's view follows each part's transaction by itself, through Dexie): this is the host's
    /// own, and the engine's `onReceived` at the end leaves out what was told here. Only the
    /// engine's merge (`mergeStored`) writes in steps.
    async fn modify_in_steps(
        &self,
        ids: &[String],
        f: Modify<'_>,
        steps: &mut impl Steps,
    ) -> Option<Result<(), StorageError>> {
        self.bridge.told.borrow_mut().clear();
        for (n, part) in ids.chunks(MODIFY_PART).enumerate() {
            if n > 0
                && let Err(e) = steps.pause().await
            {
                self.bridge.told.borrow_mut().clear();
                return Some(Err(e));
            }
            // By id, as `f`'s own callers keep it: a part tried again calls `f` again, the last
            // call counts.
            let mut changed: BTreeSet<String> = BTreeSet::new();
            let mut watch = |cur: Option<LocalRecord>, id: &str| {
                let before = cur.as_ref().and_then(|c| c.payload.clone());
                let next = f(cur, id);
                match &next {
                    Ok(Some(r)) if r.payload.is_some() && r.payload != before => {
                        changed.insert(id.to_owned());
                    }
                    _ => {
                        changed.remove(id);
                    }
                }
                next
            };
            if let Err(e) = self.modify_once(part, &mut watch).await {
                self.bridge.told.borrow_mut().clear();
                return Some(Err(e));
            }
            let ids: Vec<String> = part
                .iter()
                .filter(|id| changed.contains(*id))
                .cloned()
                .collect();
            if !ids.is_empty() {
                self.bridge.told.borrow_mut().extend(ids.iter().cloned());
                self.bridge.tell(Effect::Sync(SyncOp::Received { ids }));
            }
        }
        Some(Ok(()))
    }
    async fn remove(&self, ids: &[String]) -> Result<(), StorageError> {
        self.done(StorageOp::Remove { ids: ids.to_vec() }).await
    }
    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>, StorageError> {
        let revs = revs
            .iter()
            .map(|(id, rev)| RevOf {
                id: id.clone(),
                rev: *rev,
            })
            .collect();
        let op = StorageOp::RemoveUnchanged { revs };
        match self.ask(op, Expects::Ids).await {
            Answer::Ids { ids } => Ok(ids),
            other => Err(storage_error(other)),
        }
    }
    async fn get_meta(&self, key: &str) -> Result<Option<String>, StorageError> {
        let op = StorageOp::GetMeta {
            key: key.to_owned(),
        };
        match self.ask(op, Expects::Meta).await {
            Answer::Meta { value } => Ok(value),
            other => Err(storage_error(other)),
        }
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<(), StorageError> {
        self.done(StorageOp::SetMeta {
            key: key.to_owned(),
            value: value.to_owned(),
        })
        .await
    }
    /// Read, `f`, compare-and-set ([`StorageOp::SetMetaIf`]), again on a conflict.
    async fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<(), StorageError> {
        for _ in 0..MAX_TRIES {
            let expected = self.get_meta(key).await?;
            let Some(value) = f(expected.clone()) else {
                return Ok(());
            };
            let op = StorageOp::SetMetaIf {
                key: key.to_owned(),
                expected,
                value,
            };
            match self.ask(op, Expects::Put).await {
                Answer::Put { conflicts } if conflicts.is_empty() => return Ok(()),
                Answer::Put { .. } => {}
                other => return Err(storage_error(other)),
            }
        }
        Err(StorageError("the value kept changing".to_owned()))
    }
    async fn clear(&self) -> Result<(), StorageError> {
        self.done(StorageOp::Clear).await
    }
}

/// Sends `request` ([`ServerOp::Fetch`]); the status and the body of whatever came back. No
/// answer at all ([`Answer::Failed`]) is the network's failure, which passes by itself.
async fn fetch(
    bridge: &Rc<Bridge>,
    request: HttpRequest,
) -> Result<(u16, Vec<u8>), TransportError> {
    let body = match request.body {
        Body::Bytes(b) => b,
        Body::Text(t) => t.into_bytes(),
        Body::None => Vec::new(),
    };
    let op = ServerOp::Fetch {
        method: request.method,
        path: request.path,
        headers: request
            .headers
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
        body,
        #[cfg(feature = "screens")]
        anonymous: false,
        #[cfg(feature = "screens")]
        server: None,
    };
    match bridge.ask(Effect::Server(op), Expects::Response).await {
        Answer::Response { status, body } => Ok((status, body)),
        Answer::Failed { message } => Err(TransportError::Network(message)),
        _ => Err(TransportError::Other("the wrong kind of answer".to_owned())),
    }
}

/// `Transport` as HTTP requests ([`ServerOp::Fetch`]), `fetchTransport`'s, with file storage
/// ([`HostFiles`]).
#[derive(Debug)]
pub struct HostTransport {
    bridge: Rc<Bridge>,
    files: HostFiles,
}

impl HostTransport {
    /// A transport over `bridge`.
    #[must_use]
    pub fn new(bridge: Rc<Bridge>) -> Self {
        let files = HostFiles {
            bridge: Rc::clone(&bridge),
            uploads: Cell::new(Uploads::default()),
        };
        Self { bridge, files }
    }

    /// A sync request's answer, as `transport.ts` reads it.
    async fn sync<T: serde::de::DeserializeOwned>(
        &self,
        request: Result<HttpRequest, WireError>,
    ) -> Result<T, TransportError> {
        let request = request.map_err(|e| TransportError::Other(e.to_string()))?;
        let (status, body) = fetch(&self.bridge, request).await?;
        sync_answer(status, &body)
    }
}

impl Transport for HostTransport {
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
    ) -> Result<PullResponse, TransportError> {
        let page: PullResponse = self.sync(pull_request(cursors, epoch)).await?;
        // The first sync's count, page by page (the web's `countingPulls`).
        if let Some(pulled) = self.bridge.first_sync.get() {
            let pulled = pulled + page.records.len() as u64;
            self.bridge.first_sync.set(Some(pulled));
            self.bridge
                .tell(Effect::Sync(SyncOp::FirstSync { on: true, pulled }));
        }
        Ok(page)
    }
    async fn push(&self, request: &PushRequest) -> Result<PushResponse, TransportError> {
        self.sync(push_request(request)).await
    }
    /// Always there: a server without it answers 404, which the engine takes as done.
    async fn forget(
        &self,
        request: &ForgetRequest,
    ) -> Option<Result<ForgetResponse, TransportError>> {
        Some(self.sync(forget_request(request)).await)
    }
    type Files = HostFiles;
    fn files(&self) -> Option<&HostFiles> {
        Some(&self.files)
    }
}

/// `fetchTransport`'s `files`: the file endpoints as [`ServerOp::Fetch`] requests, an upload
/// that tries again after [`ServerOp::Wait`]s (the kernel's [`Upload`], over the host's one
/// [`Uploads`]).
///
/// Left out: `progress` (uploads report none), and the device's connectivity: the core can't see
/// it, so an upload is always `offline = false` and a dead connection costs its three waits
/// (20 s) before it fails. A shell that knows better answers the waits early or the fetches with
/// [`Answer::Failed`] at once, and an upload that spent its tries leaves the next ones one try
/// for a minute.
#[derive(Debug)]
pub struct HostFiles {
    bridge: Rc<Bridge>,
    uploads: Cell<Uploads>,
}

impl HostFiles {
    /// A plain request's answer: `Ok` for 2xx ([`sent`]).
    async fn send(&self, request: HttpRequest) -> Result<Vec<u8>, TransportError> {
        let (status, body) = fetch(&self.bridge, request).await?;
        sent(status, &body)?;
        Ok(body)
    }

    /// Asks the shell to wait `ms`. Any answer ends the wait: a shell that fails it can't wait.
    async fn wait(&self, ms: u64) {
        let _ = self
            .bridge
            .ask(Effect::Server(ServerOp::Wait { ms }), Expects::Done)
            .await;
    }
}

impl HostFiles {
    /// The tries of an upload, `fetchTransport`'s loop: `send` makes one try; after each, the
    /// kernel's [`Upload::after`] says stored, failed or wait (then [`ServerOp::Wait`]). A
    /// caller that streams its body ([`TransferOp::Upload`]) passes the try's own request.
    pub(crate) async fn tries<F, Fut>(&self, mut send: F) -> Result<(), TransportError>
    where
        F: FnMut() -> Fut,
        Fut: Future<Output = Result<(), TransportError>>,
    {
        let mut upload = Upload::default();
        loop {
            let outcome = send().await;
            let mut uploads = self.uploads.get();
            let step = upload.after(&mut uploads, outcome, self.bridge.now.get(), false);
            self.uploads.set(uploads);
            match step {
                UploadStep::Stored => return Ok(()),
                UploadStep::Fail(err) => return Err(err),
                UploadStep::Wait(ms) => self.wait(ms).await,
            }
        }
    }
}

/// Local mode's stored file of attachment `id` ([`TransferOp::Store`]).
#[cfg(feature = "screens")]
#[must_use]
pub fn local_file(id: &str) -> String {
    format!("{id}.local")
}

#[cfg(feature = "screens")]
impl HostFiles {
    /// A local mode file op ([`TransferOp::Discard`], [`TransferOp::Copy`]): done, or the
    /// shell's failure.
    async fn local(&self, op: TransferOp) -> Result<(), TransportError> {
        match self.bridge.ask(Effect::Transfer(op), Expects::Done).await {
            Answer::Done => Ok(()),
            Answer::Failed { message } => Err(TransportError::Other(message)),
            _ => Err(TransportError::Other("the wrong kind of answer".to_owned())),
        }
    }
}

impl FileTransport for HostFiles {
    /// The upload's tries ([`HostFiles::tries`]), each sending `data` as it is.
    async fn put(
        &self,
        space: &str,
        id: &str,
        item: &str,
        data: &[u8],
        _progress: Option<Progress>,
    ) -> Result<(), TransportError> {
        self.tries(|| async {
            self.send(put_request(space, id, item, data.to_vec()))
                .await
                .map(drop)
        })
        .await
    }
    async fn get(&self, space: &str, id: &str) -> Result<Vec<u8>, TransportError> {
        self.send(get_request(space, id)).await
    }
    async fn delete(&self, space: &str, id: &str) -> Result<(), TransportError> {
        #[cfg(feature = "screens")]
        if self.bridge.local.get() {
            return self
                .local(TransferOp::Discard {
                    file: local_file(id),
                })
                .await;
        }
        self.send(delete_request(space, id)).await.map(drop)
    }
    async fn copy(
        &self,
        from: &FileRef,
        to_space: &str,
        to_item: &str,
        to_id: Option<&str>,
    ) -> Result<(), TransportError> {
        // Local mode's (the web's `localFiles`): ids are unique across lists, so a file moved
        // along stays where it is; a copy under a new id is a copy of the stored file.
        #[cfg(feature = "screens")]
        if self.bridge.local.get() {
            let Some(to) = to_id.filter(|to| *to != from.id) else {
                return Ok(());
            };
            let op = TransferOp::Copy {
                file: local_file(&from.id),
                to: local_file(to),
            };
            return self.local(op).await;
        }
        let request = copy_request(from, to_space, to_item, to_id)
            .map_err(|e| TransportError::Other(e.to_string()))?;
        self.send(request).await.map(drop)
    }
    async fn missing(&self, files: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        // Local mode has no server to lose a file.
        #[cfg(feature = "screens")]
        if self.bridge.local.get() {
            return Some(Ok(Vec::new()));
        }
        let request = match missing_request(files) {
            Ok(request) => request,
            Err(e) => return Some(Err(TransportError::Other(e.to_string()))),
        };
        Some(match fetch(&self.bridge, request).await {
            Ok((status, body)) => missing_answer(status, &body, files),
            Err(e) => Err(e),
        })
    }
}

/// `Shell`: the time from the last answer, random bytes from the core's stream, the callbacks as
/// notifications ([`SyncOp`]), `beforeMerge` as a request.
#[derive(Debug)]
pub struct HostShell {
    /// The bridge.
    pub bridge: Rc<Bridge>,
    /// The core's random stream.
    pub random: Rc<RefCell<Stream>>,
    /// Whether to ask [`SyncOp::BeforeMerge`] (the shell opened the engine with it).
    pub before_merge: bool,
}

impl Shell for HostShell {
    fn wall(&self) -> i64 {
        self.bridge.now.get()
    }
    fn fill_random(&self, dest: &mut [u8]) {
        self.random.borrow_mut().fill(dest);
    }
    fn on_status(&self, status: SyncStatus, error: Option<&str>) {
        let status = match status {
            SyncStatus::Idle => "idle",
            SyncStatus::Syncing => "syncing",
            SyncStatus::Error => "error",
        };
        self.bridge.tell(Effect::Sync(SyncOp::Status {
            status: status.to_owned(),
            error: error.map(str::to_owned),
            code: None,
        }));
    }
    /// A failed sync's status names the server's code too, for the apps' limit and update
    /// notices (`syncLimitNotice(err.code)`).
    fn on_failed(&self, error: &EngineError) {
        self.bridge.tell(Effect::Sync(SyncOp::Status {
            status: "error".to_owned(),
            error: Some(error.to_string()),
            code: error.http_code().map(str::to_owned),
        }));
    }
    /// What a merge in steps told part by part ([`HostStorage::modify_in_steps`]) isn't told
    /// again; the rest is, as one `Received`.
    fn on_received(&self, records: &[Received]) {
        let told = std::mem::take(&mut *self.bridge.told.borrow_mut());
        let ids: Vec<String> = records
            .iter()
            .filter(|r| !told.contains(&r.id))
            .map(|r| r.id.clone())
            .collect();
        if !ids.is_empty() {
            self.bridge.tell(Effect::Sync(SyncOp::Received { ids }));
        }
        #[cfg(feature = "screens")]
        if self.bridge.first_sync.get().is_none() {
            self.bridge.arrived.borrow_mut().extend(
                records
                    .iter()
                    .filter(|r| {
                        matches!(
                            r.after.get("type").and_then(serde_json::Value::as_str),
                            Some("item" | "comment")
                        )
                    })
                    .cloned(),
            );
        }
    }
    fn on_paused(&self, space_ids: &[String]) {
        #[cfg(feature = "screens")]
        {
            *self.bridge.paused.borrow_mut() = space_ids.to_vec();
        }
        self.bridge.tell(Effect::Sync(SyncOp::Paused {
            spaces: space_ids.to_vec(),
        }));
    }
    fn on_full(&self, space_ids: &[String]) {
        *self.bridge.full.borrow_mut() = space_ids.to_vec();
        self.bridge.tell(Effect::Sync(SyncOp::Full {
            spaces: space_ids.to_vec(),
        }));
    }
    fn on_refused(&self, count: usize) {
        self.bridge.refused.set(count);
    }
    fn warn(&self, message: &str) {
        self.bridge.tell(Effect::Sync(SyncOp::Warn {
            message: message.to_owned(),
        }));
    }
    /// Here, as the default: the jobs hold keys, which mustn't reach a request. Timestamps are
    /// checked against the latest time known, not an old event's.
    async fn open_records(&self, jobs: Vec<OpenJob>) -> Result<Vec<OpenResult>, ShellError> {
        let now = self.bridge.latest.get();
        Ok(ensydo_kernel::sync::open::open_records(&jobs, now))
    }
    /// [`SyncOp::BeforeMerge`], when the shell asked for it at open: the merge waits for its
    /// answer, and a failure fails the sync. The answer's time ends the wait (`heldMs`).
    async fn before_merge(&self, held_ms: i64) -> Result<(), ShellError> {
        if !self.before_merge {
            return Ok(());
        }
        let op = Effect::Sync(SyncOp::BeforeMerge { held_ms });
        match self.bridge.ask(op, Expects::Done).await {
            Answer::Done => Ok(()),
            Answer::Failed { message } => Err(ShellError(message)),
            _ => Err(ShellError("the wrong kind of answer".to_owned())),
        }
    }
    /// The other tasks get a turn. The core's step doesn't end here: it ends at the next part's
    /// read, which the shell answers, so the shell's other events and answers come in between
    /// the parts anyway.
    async fn pause_for_page(&self) {
        yield_now().await;
    }
}
