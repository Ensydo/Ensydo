//! Port of part of the TS core's `sync/engine.ts`: creating the engine, local writes
//! (`write`, `writeMany`), following the trash, and the activity history those writes queue.

use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::MAX_PAYLOAD_BYTES;
use indexmap::IndexMap;
use serde_json::Value;

use super::{
    EngineError, HistoryChange, LOCAL_FORMAT, LOG_STEP, Options, RecordRef, Rescued, Result, State,
    SyncEngine, meta,
};
use crate::history::{
    HISTORY_HOLD_MS, append_entries, chunk_open, item_entries, list_entries, with_via,
};
use crate::hlc::Hlc;
use crate::js::stringify;
use crate::merge::{Obj, max_t, normalize, payloads_equal};
use crate::schema::is_personal_only;
use crate::sync::gate::{self, Gate, Lock};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{Abort, LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::trash_flipped;

/// `newDeviceId` (`ids.rs`), from the shell's random bytes.
fn new_device_id(shell: &impl Shell) -> String {
    crate::ids::new_device_id(&mut ShellRandom(shell))
}

fn kind_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

/// What a write puts into the activity history.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Log {
    None,
    /// What was done here.
    Own,
    /// What was changed elsewhere ([`HistoryChange::brought`]).
    Brought,
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `SyncEngine.create`: opens the engine on local storage.
    ///
    /// # Errors
    /// `NewerData` for local data of a newer schema; storage and merge failures.
    pub async fn create(storage: St, transport: T, shell: Sh, opts: Options) -> Result<Self> {
        // Local data from before schema 4 (a device not opened until the old formats were
        // dropped) can't be read any more: start over from the server. Data of a newer schema
        // (an older build opened after a newer one) isn't this build's to delete: its edits may
        // not have reached a server yet (0pTdpHbX).
        // In one round, as TS's `Promise.all`: a cold start waits for one storage read (2Qf6W0KK).
        type Read = core::result::Result<Option<String>, crate::sync::storage::StorageError>;
        let reads: Vec<gate::Boxed<'_, Read>> = [
            meta::SCHEMA,
            meta::LOCAL_FORMAT,
            meta::DEVICE,
            meta::CLOCK,
            meta::RESCUED,
            meta::MOVES_TO_CHECK,
            meta::CUT_MOVES,
            meta::SPACE_DELETES,
            meta::PURGES,
        ]
        .into_iter()
        .map(|key| Box::pin(storage.get_meta(key)) as gate::Boxed<'_, Read>)
        .collect();
        let mut read = gate::all(reads).await.into_iter();
        let mut next = || -> Result<Option<String>> { Ok(read.next().transpose()?.flatten()) };
        let stored = next()?;
        let format = next()?;
        let stored_device = next()?;
        let stored_clock = next()?;
        let rescued = next()?;
        let to_check = next()?;
        let cut_moves = next()?;
        let deletions = [next()?, next()?];
        if let Some(stored) = &stored {
            let schema = crate::js::number(stored);
            #[expect(clippy::cast_precision_loss, reason = "a small schema number")]
            if schema > PAYLOAD_SCHEMA as f64 {
                return Err(EngineError::NewerData { schema });
            }
        }
        let mut saved = stored_clock;
        if stored.as_deref() != Some(PAYLOAD_SCHEMA.to_string().as_str()) {
            let old: Vec<String> = storage.all().await?.into_iter().map(|r| r.id).collect();
            if !old.is_empty() {
                storage.remove(&old).await?;
                storage.set_meta(meta::CURSORS, "{}").await?;
                storage.set_meta(meta::CLOCK, "").await?;
                saved = Some(String::new());
            }
            storage
                .set_meta(meta::SCHEMA, &PAYLOAD_SCHEMA.to_string())
                .await?;
        }
        if format.as_deref() != Some(LOCAL_FORMAT) {
            let ids: Vec<String> = storage
                .all()
                .await?
                .into_iter()
                .filter(|r| {
                    r.payload
                        .as_ref()
                        .is_some_and(|p| matches!(kind_of(p), "item" | "template"))
                })
                .map(|r| r.id)
                .collect();
            // TS throws from inside the callback, which aborts the transaction: the error is
            // kept, the transaction aborted, and the error returned rather than the abort's.
            let mut failed: Option<EngineError> = None;
            let done = storage
                .modify(&ids, &mut |cur, _| {
                    let Some(cur) = cur else {
                        return Ok(None);
                    };
                    let Some(current) = cur.payload.as_ref() else {
                        return Ok(None);
                    };
                    match normalize(current) {
                        Ok(payload) if payloads_equal(&payload, current) => Ok(None),
                        Ok(payload) => Ok(Some(LocalRecord {
                            payload: Some(payload),
                            ..cur
                        })),
                        Err(e) => {
                            failed = Some(e.into());
                            Err(Abort)
                        }
                    }
                })
                .await;
            if let Some(e) = failed {
                return Err(e);
            }
            done?;
            storage.set_meta(meta::LOCAL_FORMAT, LOCAL_FORMAT).await?;
        }
        let device = match stored_device {
            Some(d) if d.encode_utf16().count() == crate::ids::DEVICE_ID_LENGTH => d,
            _ => {
                let d = new_device_id(&shell);
                storage.set_meta(meta::DEVICE, &d).await?;
                d
            }
        };
        let mut hlc = Hlc::new(&device).map_err(|e| EngineError::Other(e.to_string()))?;
        // The clock is read on each receive, as TS's `Hlc` reads `opts.clock` there.
        let receive = |hlc: &mut Hlc, remote: &str| {
            let physical = u64::try_from(shell.wall()).unwrap_or(0);
            hlc.receive(remote, physical)
                .map_err(|e| EngineError::Other(e.to_string()))
        };
        // Never issue timestamps below ones already stored locally.
        match saved.as_deref().filter(|s| !s.is_empty()) {
            Some(saved) => {
                receive(&mut hlc, saved)?;
                // The app may have been killed after an edit was stored and before the clock was:
                // with the edit's timestamp again, a later one would pass for it (8nq2R9Xq).
                hlc.resume(u64::try_from(shell.wall()).unwrap_or(0));
            }
            None => {
                for r in storage.all().await? {
                    if let Some(p) = &r.payload {
                        receive(&mut hlc, &max_t(p)?)?;
                    }
                }
            }
        }
        let mut state = State {
            master_key: opts.master_key,
            ..State::default()
        };
        // (Stored already: written again only once it moved on.)
        let had_clock = saved.as_deref().is_some_and(|s| !s.is_empty());
        if let Some(saved) = saved.filter(|s| !s.is_empty()) {
            state.saved_clock = Some(saved);
        }
        let engine = Self {
            storage,
            transport,
            shell,
            hlc: std::cell::RefCell::new(hlc),
            user_id: opts.user_id,
            history_hold_ms: opts.history_hold_ms.unwrap_or(HISTORY_HOLD_MS),
            via: opts.via,
            state: std::cell::RefCell::new(state),
            log_lock: Lock::default(),
            rekeyed: Gate::default(),
        };
        // TS starts `personalRekeyed = rekeyPersonal()` here for an unlocked engine; here
        // keyring's `personal_rekeyed()` starts it lazily with the first call that waits for it.
        let clock = engine.save_clock().await;
        if !had_clock {
            clock?;
        } // Else the app opens on a full device too; the next edit saves the clock.
        // Kept records not brought over yet (repo/moved.ts): looked at again with the first sync.
        // (After the clock is saved, as in TS, so a bad value fails create with it stored.)
        let kept: Vec<Rescued> = match rescued.as_deref() {
            Some(r) if !r.is_empty() => serde_json::from_str(r)?,
            _ => Vec::new(),
        };
        // And what a sync before found to look at, when the app was closed before it did.
        let to_check: Vec<String> = match to_check.as_deref() {
            Some(ids) if !ids.is_empty() => serde_json::from_str(ids)?,
            _ => Vec::new(),
        };
        engine
            .st()
            .moves_to_check
            .extend(crate::moved::rescued_ids(&kept).into_iter().chain(to_check));
        // A move the app was closed in the middle of: the task is in both lists until it's
        // finished. (Where that fails, at the next start.)
        let some = |m: Option<String>| m.is_some_and(|m| !m.is_empty() && m != "[]");
        if some(cut_moves) {
            engine.finish_cut_moves(None).await;
        }
        // The same for what was being deleted for good, before it can be restored.
        if deletions.into_iter().any(some)
            && let Err(e) = Box::pin(crate::repo::trash::finish_cut_deletions(&engine)).await
        {
            engine.shell.warn(&format!(
                "what was being deleted for good before is still here: {e}"
            ));
        }
        Ok(engine)
    }

    /// `write`: applies a local change: `f` gets the current payload (`None` if new) and returns
    /// the new one.
    ///
    /// # Errors
    /// What `f` fails with, "Record … is in another space", `RecordTooLarge`, storage failures.
    pub async fn write(
        &self,
        r: &RecordRef,
        mut f: impl FnMut(Option<&Obj>) -> Result<Obj>,
    ) -> Result<()> {
        self.write_each(
            std::slice::from_ref(r),
            &mut |cur, _| f(cur),
            Log::Own,
            None,
        )
        .await
    }

    /// `write` for what was changed elsewhere, such as in a task's old list after it was moved
    /// here: in the activity history too, but never as part of what was just written here (LJ3R4UAp).
    ///
    /// # Errors
    /// As [`SyncEngine::write`].
    pub(crate) async fn write_brought(
        &self,
        r: &RecordRef,
        mut f: impl FnMut(Option<&Obj>) -> Result<Obj>,
    ) -> Result<()> {
        self.write_each(
            std::slice::from_ref(r),
            &mut |cur, _| f(cur),
            Log::Brought,
            None,
        )
        .await
    }

    /// `writeMany`: like `write` for several records, in one storage transaction: either all
    /// changes land or none (an error of one aborts it: [`Abort`]). `history: false`: not in
    /// the activity history (a fix-up nobody made, run on every device).
    ///
    /// # Errors
    /// As [`SyncEngine::write`].
    pub async fn write_many(
        &self,
        refs: &[RecordRef],
        mut f: impl FnMut(Option<&Obj>, &RecordRef) -> Result<Obj>,
        history: bool,
    ) -> Result<()> {
        let log = if history { Log::Own } else { Log::None };
        self.write_each(refs, &mut f, log, None).await
    }

    /// [`SyncEngine::write_many`] for copies of records: one this makes gets, in the same
    /// transaction, the last synced version of what it was made from (`synced`, by copy), as what
    /// its texts merge against where another device made the same copy. That's the one read with
    /// what the copy takes over: the two belong together. One that's here already keeps its own,
    /// or none: its texts needn't come from that version.
    pub(crate) async fn write_copies(
        &self,
        refs: &[RecordRef],
        mut f: impl FnMut(Option<&Obj>, &RecordRef) -> Result<Obj>,
        synced: &IndexMap<String, Obj>,
    ) -> Result<()> {
        self.write_each(refs, &mut f, Log::Own, Some(synced)).await
    }

    /// [`SyncEngine::write_many`], compiled once: as a generic, the core held a copy for each of
    /// its twenty callers (100 KB).
    async fn write_each(
        &self,
        refs: &[RecordRef],
        f: &mut dyn FnMut(Option<&Obj>, &RecordRef) -> Result<Obj>,
        log: Log,
        starts: Option<&IndexMap<String, Obj>>,
    ) -> Result<()> {
        let by_id: IndexMap<&str, &RecordRef> = refs.iter().map(|r| (r.id.as_str(), r)).collect();
        let ids: Vec<String> = by_id.keys().map(|id| (*id).to_owned()).collect();
        // What changed in tasks and lists, for the activity history; by ID, as a retried
        // transaction calls back again.
        let mut changes: IndexMap<String, HistoryChange> = IndexMap::new();
        let at = self.wall();
        let mut keys_touched = false;
        // Tasks and habits this write takes into the trash or out of it (by ID: may run twice).
        let mut flipped: IndexMap<String, (String, String)> = IndexMap::new();
        let mut failed: Option<EngineError> = None;
        let personal = self.personal_space();
        let via = self.via.as_deref();
        let mut step = |stored: Option<LocalRecord>, id: &str| -> Result<Option<LocalRecord>> {
            let Some(r) = by_id.get(id) else {
                return Ok(None);
            };
            let (space_id, key_id) = (&r.space_id, &r.key_id);
            let mut cur = stored;
            // Someone else's record under the ID of one of the user's own (a derived ID,
            // squatted from a shared list): the user's own record takes its place here (see
            // mergeIncoming).
            let squatted =
                cur.as_ref().is_some_and(|c| c.space_id != *space_id) && space_id == personal;
            if squatted {
                cur = None;
            }
            if cur.as_ref().is_some_and(|c| c.space_id != *space_id) {
                return Err(EngineError::Other(format!(
                    "Record {id} is in another space"
                )));
            }
            let current = cur.as_ref().and_then(|c| c.payload.as_ref());
            let payload = normalize(&f(current, r)?)?;
            let kind = kind_of(&payload).to_owned();
            if kind == "key" || kind == "contact" {
                keys_touched = true;
            }
            if squatted && !is_personal_only(&kind) {
                return Err(EngineError::Other(format!(
                    "Record {id} is in another space"
                )));
            }
            if space_id != personal && is_personal_only(&kind) {
                return Err(EngineError::Other(format!(
                    "A {kind} record belongs in the personal space"
                )));
            }
            // Reject here rather than at push time: a record the server refuses would fail
            // every sync.
            let value = Value::Object(payload);
            let bytes = stringify(&value).len();
            let Value::Object(payload) = value else {
                return Ok(None);
            };
            if bytes > MAX_PAYLOAD_BYTES {
                return Err(EngineError::RecordTooLarge { bytes });
            }
            let before = cur.as_ref().and_then(|c| c.payload.as_ref());
            if trash_flipped(before, &payload) {
                flipped.insert(id.to_owned(), (kind.clone(), space_id.clone()));
            } else {
                flipped.shift_remove(id);
            }
            if log == Log::None {
                // Not in the history.
            } else if kind == "item" {
                let entries = with_via(item_entries(id, before, &payload, at), via);
                let moved_from = if before.is_none() {
                    payload
                        .get("fields")
                        .and_then(|f| f.get("formerIds"))
                        .and_then(Value::as_array)
                        .and_then(|former| former.last())
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                } else {
                    None
                };
                if !entries.is_empty() {
                    changes.insert(
                        id.to_owned(),
                        HistoryChange {
                            space_id: space_id.clone(),
                            entries,
                            moved_from,
                            brought: log == Log::Brought,
                        },
                    );
                }
            } else if kind == "list" {
                let entries = with_via(list_entries(id, before, &payload, at), via);
                if !entries.is_empty() {
                    changes.insert(
                        id.to_owned(),
                        HistoryChange {
                            space_id: space_id.clone(),
                            entries,
                            moved_from: None,
                            brought: log == Log::Brought,
                        },
                    );
                }
            }
            Ok(Some(LocalRecord {
                id: id.to_owned(),
                space_id: space_id.clone(),
                key_id: key_id.clone(),
                payload: Some(payload),
                seq: cur.as_ref().map_or(0, |c| c.seq),
                dirty: true,
                rev: cur.as_ref().map_or(0, |c| c.rev) + 1,
                synced: match &cur {
                    Some(c) => c.synced.clone(),
                    None => starts
                        .and_then(|s| s.get(id))
                        .filter(|from| kind_of(from) == kind)
                        .cloned(),
                },
                sent: cur.as_ref().map(|c| c.sent.clone()).unwrap_or_default(),
                pending: cur.and_then(|c| c.pending),
            }))
        };
        // A clock that couldn't be saved (the device was full, at the start or after an edit) goes
        // first, if it only counts on: `Hlc::resume` goes past what was issued since the last save
        // from that same time, not past what the failed one had gone on to.
        if self.clock_ahead() && self.state.borrow().saved_clock.is_none() {
            let _ = self.save_clock().await;
        }
        // TS throws from inside the callback, which aborts the transaction: the error is kept
        // and returned rather than the abort's.
        let done = self
            .storage
            .modify(&ids, &mut |stored, id| match step(stored, id) {
                Ok(record) => Ok(record),
                Err(e) => {
                    failed = Some(e);
                    Err(Abort)
                }
            })
            .await;
        if let Some(e) = failed {
            return Err(e);
        }
        done?;
        // The change is stored: what fails from here on (the device is full) doesn't fail it, or
        // the person is told it wasn't saved and adds the same task again. The clock is saved
        // with the next edit, and a start behind it goes past what wasn't (`Hlc::resume`).
        let _ = self.save_clock().await;
        if keys_touched {
            self.keys_changed();
        }
        if !flipped.is_empty() && self.trash_follow(&flipped).await.is_err() {
            self.st().trash_unfollowed.extend(flipped);
        }
        // Written behind the edit (the app animates what it did right after): purges, syncs and
        // flushes wait for it (`history_written`, which the shell starts after each call that wrote).
        if !changes.is_empty() {
            self.st().history.push(changes.into_values().collect());
        }
        Ok(())
    }

    /// `touch`: marks records to be pushed again as they are (synced ones with a payload, in
    /// puts of 49).
    pub(crate) async fn touch(&self, ids: &[String]) -> Result<()> {
        for chunk in ids.chunks(49) {
            self.storage
                .modify(chunk, &mut |cur, _| {
                    Ok(cur
                        .filter(|c| c.payload.is_some() && !c.dirty)
                        .map(|c| LocalRecord {
                            dirty: true,
                            rev: c.rev + 1,
                            ..c
                        }))
                })
                .await?;
        }
        Ok(())
    }

    /// The comments and logs that couldn't follow their task or habit into the trash or out of it
    /// when it was written ([`State::trash_unfollowed`]).
    pub(crate) async fn trash_catch_up(&self) -> Result<()> {
        let late = std::mem::take(&mut self.st().trash_unfollowed);
        if late.is_empty() {
            return Ok(());
        }
        let done = self.trash_follow(&late).await;
        if done.is_err() {
            let mut st = self.st();
            for (id, of) in late {
                st.trash_unfollowed.entry(id).or_insert(of);
            }
        }
        done
    }

    /// `backfillTrashMarks`: once per device, its trash goes out with the trash mark
    /// ([`SyncEngine::trash_backfill`]). (`trashSync`'s lazy import has no meaning here.)
    pub(crate) async fn backfill_trash_marks(&self) -> Result<()> {
        if self.state.borrow().trash_backfilled {
            return Ok(());
        }
        if self
            .storage
            .get_meta(meta::TRASH_MARKS)
            .await?
            .is_none_or(|s| s.is_empty())
        {
            self.trash_backfill().await?;
            self.storage.set_meta(meta::TRASH_MARKS, "1").await?;
        }
        self.st().trash_backfilled = true;
        Ok(())
    }

    /// Gives records made here and never synced (`synced`, by ID) the last synced version of the
    /// record they were made from (a move's copies), as what text merges against. Copies other
    /// devices make of the same record under the same ID (repo/moved.ts) then merge line by line,
    /// not last write wins. Only for a noted move's own copies, as their texts come from that
    /// version: those of an app from before [`SyncEngine::write_copies`] may have none yet.
    pub(crate) async fn start_all_from(&self, synced: &IndexMap<String, Obj>) -> Result<()> {
        if synced.is_empty() {
            return Ok(());
        }
        let ids: Vec<String> = synced.keys().cloned().collect();
        self.storage
            .modify(&ids, &mut |cur, id| {
                let Some(from) = synced.get(id) else {
                    return Ok(None);
                };
                Ok(cur
                    .filter(|c| {
                        c.seq == 0
                            && c.synced.is_none()
                            && c.payload
                                .as_ref()
                                .is_some_and(|p| kind_of(p) == kind_of(from))
                    })
                    .map(|c| LocalRecord {
                        synced: Some(from.clone()),
                        sent: Vec::new(),
                        ..c
                    }))
            })
            .await?;
        Ok(())
    }

    /// `flushHistory`: has the next sync push the activity history waiting on this device (the
    /// app goes away). Whether there is any.
    ///
    /// # Errors
    /// Storage failures.
    pub async fn flush_history(&self) -> Result<bool> {
        self.history_written().await?;
        let held = self
            .storage
            .dirty()
            .await?
            .iter()
            .any(|r| r.payload.as_ref().is_some_and(|p| kind_of(p) == "log") && r.seq == 0);
        if held {
            let mut st = self.st();
            st.flush_next = true;
            st.open_chunks.clear();
        }
        Ok(held)
    }

    /// Whether edits left history that isn't stored yet: the shell starts
    /// [`SyncEngine::history_written`] after a call that did.
    pub fn history_waits(&self) -> bool {
        !self.state.borrow().history.is_empty()
    }

    /// `historyWritten`: resolves once the history of the edits so far is stored: writes what
    /// `write_many` queued (`void this.log(…)` in TS), in order. Failures are warned about, never
    /// returned.
    ///
    /// # Errors
    /// None today; kept `Result` for the callers' `?`.
    pub async fn history_written(&self) -> Result<()> {
        let _held = self.log_lock.lock().await;
        loop {
            let batch = {
                let mut st = self.st();
                if st.history.is_empty() {
                    break;
                }
                st.history.remove(0)
            };
            self.log(&batch).await;
        }
        Ok(())
    }

    /// `log`: appends entries to the lists' log chunks (history.ts). Never fails the edit it's
    /// about. Runs with `log_lock` held (`history_written`).
    async fn log(&self, changes: &[HistoryChange]) {
        if let Err(e) = self.log_changes(changes).await {
            self.shell
                .warn(&format!("activity history not written {e}"));
        }
    }

    async fn log_changes(&self, changes: &[HistoryChange]) -> Result<()> {
        let mut by_space: IndexMap<String, Vec<Value>> = IndexMap::new();
        // (All of one write.)
        let brought = changes.iter().any(|c| c.brought);
        for c in changes {
            // A moved task is a new record with the old ID in formerIds: "moved" here, "moved
            // out" there (the old record is still here: it's purged after the copy is made).
            // (`c.movedFrom ? …`: an empty ID is none.)
            let old = match c.moved_from.as_deref().filter(|f| !f.is_empty()) {
                Some(from) => self.storage.get(from).await?,
                None => None,
            };
            for e in &c.entries {
                match &old {
                    Some(old)
                        if old.space_id != c.space_id
                            && e.get("k").and_then(Value::as_str) == Some("created") =>
                    {
                        let mut moved = e.clone();
                        if let Value::Object(m) = &mut moved {
                            m.insert("k".into(), "moved".into());
                            m.insert("from".into(), old.space_id.clone().into());
                        }
                        by_space.entry(c.space_id.clone()).or_default().push(moved);
                        let mut out = e.clone();
                        if let Value::Object(m) = &mut out {
                            m.insert("item".into(), old.id.clone().into());
                            m.insert("k".into(), "movedOut".into());
                            m.insert("to".into(), c.space_id.clone().into());
                        }
                        by_space.entry(old.space_id.clone()).or_default().push(out);
                    }
                    _ => by_space
                        .entry(c.space_id.clone())
                        .or_default()
                        .push(e.clone()),
                }
            }
        }
        // In steps, so a big change (an import) fills several chunks, none too big to push.
        for (space_id, entries) in &by_space {
            for step in entries.chunks(LOG_STEP) {
                self.append_log(space_id, step, brought).await?;
            }
        }
        Ok(())
    }

    /// `appendLog`: appends entries to the open log chunk of a list (or starts one). `brought`: none
    /// becomes part of one that's there ([`HistoryChange::brought`]).
    async fn append_log(&self, space_id: &str, entries: &[Value], brought: bool) -> Result<()> {
        let Some(key_id) = self.current_key_id(space_id).await? else {
            return Ok(());
        };
        for _attempt in 0..3 {
            let id = {
                let mut st = self.st();
                if let Some(id) = st.open_chunks.get(space_id) {
                    id.clone()
                } else {
                    let id = crate::ids::new_id(&mut ShellRandom(&self.shell));
                    st.open_chunks.insert(space_id.to_owned(), id.clone());
                    id
                }
            };
            let mut full = false;
            let mut empty = false;
            self.storage
                .modify(std::slice::from_ref(&id), &mut |cur, _| {
                    full = false;
                    empty = false;
                    let prev = cur.as_ref().and_then(|c| c.payload.as_ref());
                    let is_log = prev.is_some_and(|p| kind_of(p) == "log");
                    // Pushed (never changed after), or full: start another.
                    if let Some(c) = &cur
                        && (c.seq > 0 || !prev.is_some_and(|p| is_log && chunk_open(p)))
                    {
                        full = true;
                        return Ok(None);
                    }
                    let mut next = match prev {
                        Some(p) if is_log => p.clone(),
                        _ => {
                            let mut base = Obj::new();
                            base.insert("type".into(), "log".into());
                            base.insert("schema".into(), PAYLOAD_SCHEMA.into());
                            base.insert("by".into(), self.user_id.clone().into());
                            base.insert("entries".into(), Value::Array(Vec::new()));
                            base.insert("t".into(), self.now().into());
                            base
                        }
                    };
                    let kept = next
                        .get("entries")
                        .and_then(Value::as_array)
                        .map_or(&[][..], Vec::as_slice);
                    let appended = if brought {
                        [kept, entries].concat()
                    } else {
                        append_entries(kept, entries)
                    };
                    if appended.is_empty() {
                        empty = true;
                        return Ok(None);
                    }
                    next.insert("entries".into(), Value::Array(appended));
                    Ok(Some(LocalRecord {
                        id: id.clone(),
                        space_id: space_id.to_owned(),
                        key_id: cur
                            .as_ref()
                            .map_or_else(|| key_id.clone(), |c| c.key_id.clone()),
                        payload: Some(next),
                        seq: 0,
                        dirty: true,
                        rev: cur.as_ref().map_or(0, |c| c.rev) + 1,
                        synced: None,
                        pending: None,
                        sent: Vec::new(),
                    }))
                })
                .await?;
            // Everything in it cancelled out (ticked and unticked): nothing to keep.
            if empty {
                self.storage.remove(std::slice::from_ref(&id)).await?;
            }
            if !full {
                return Ok(());
            }
            self.st().open_chunks.remove(space_id);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;
    use std::future::Future;
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};

    use ensydo_types::protocol::{
        ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse, ServerRecord,
    };
    use serde_json::json;

    use super::*;
    use crate::sync::engine::{BackupInfo, Rescued, RestoreOptions};
    use crate::sync::shell::{Received, SyncStatus};
    use crate::sync::storage::{Modify, Steps, StorageError};
    use crate::sync::transport::{FileRef, FileTransport, TransportError};
    use crate::sync::trash_mark::trash_parent_id;

    /// Runs a future whose awaits are all immediate (the fakes below never wait).
    fn run<F: Future>(f: F) -> F::Output {
        let mut f = pin!(f);
        let mut cx = Context::from_waker(Waker::noop());
        for _ in 0..1_000 {
            if let Poll::Ready(out) = f.as_mut().poll(&mut cx) {
                return out;
            }
        }
        panic!("the future never finished");
    }

    /// `MemoryStorage`'s `modify`: written only once every call returned.
    #[derive(Default)]
    struct Memory {
        records: RefCell<BTreeMap<String, LocalRecord>>,
        meta: RefCell<BTreeMap<String, String>>,
        /// How many more writes fit on the device (`None`: there's room).
        room: Cell<Option<u32>>,
    }

    impl Memory {
        fn fits(&self) -> Result<(), StorageError> {
            match self.room.get() {
                None => Ok(()),
                Some(0) => Err(StorageError("database or disk is full".into())),
                Some(n) => {
                    self.room.set(Some(n - 1));
                    Ok(())
                }
            }
        }
    }

    impl StorageAdapter for Memory {
        async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError> {
            Ok(self.records.borrow().get(id).cloned())
        }
        async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError> {
            let records = self.records.borrow();
            Ok(ids.iter().map(|id| records.get(id).cloned()).collect())
        }
        async fn all(&self) -> Result<Vec<LocalRecord>, StorageError> {
            Ok(self.records.borrow().values().cloned().collect())
        }
        async fn by_space(&self, _: &str) -> Result<Vec<LocalRecord>, StorageError> {
            Ok(Vec::new())
        }
        async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError> {
            Ok(Vec::new())
        }
        async fn children_of(&self, ids: &[String]) -> Result<Vec<LocalRecord>, StorageError> {
            let of = |r: &LocalRecord| trash_parent_id(r.payload.as_ref()).map(str::to_owned);
            let records = self.records.borrow();
            Ok(records
                .values()
                .filter(|r| of(r).is_some_and(|p| ids.contains(&p)))
                .cloned()
                .collect())
        }
        async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError> {
            Ok(Vec::new())
        }
        async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError> {
            Ok(Vec::new())
        }
        async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
            let mut next = Vec::new();
            for id in ids {
                let cur = self.records.borrow().get(id).cloned();
                match f(cur, id) {
                    Ok(r) => next.push((id, r)),
                    Err(Abort) => return Err(StorageError::aborted()),
                }
            }
            self.fits()?;
            let mut records = self.records.borrow_mut();
            for (id, r) in next {
                if let Some(r) = r {
                    records.insert(id.clone(), r);
                }
            }
            Ok(())
        }
        async fn modify_in_steps(
            &self,
            _: &[String],
            _: Modify<'_>,
            _: &mut impl Steps,
        ) -> Option<Result<(), StorageError>> {
            None
        }
        async fn remove(&self, _: &[String]) -> Result<(), StorageError> {
            Ok(())
        }
        async fn remove_unchanged(&self, _: &[(String, u64)]) -> Result<Vec<String>, StorageError> {
            Ok(Vec::new())
        }
        async fn get_meta(&self, key: &str) -> Result<Option<String>, StorageError> {
            Ok(self.meta.borrow().get(key).cloned())
        }
        async fn set_meta(&self, key: &str, value: &str) -> Result<(), StorageError> {
            self.fits()?;
            self.meta
                .borrow_mut()
                .insert(key.to_owned(), value.to_owned());
            Ok(())
        }
        async fn update_meta(
            &self,
            key: &str,
            f: &mut dyn FnMut(Option<String>) -> Option<String>,
        ) -> Result<(), StorageError> {
            let cur = self.meta.borrow().get(key).cloned();
            if let Some(next) = f(cur) {
                self.meta.borrow_mut().insert(key.to_owned(), next);
            }
            Ok(())
        }
        async fn clear(&self) -> Result<(), StorageError> {
            Ok(())
        }
    }

    struct Offline;

    impl FileTransport for Offline {
        async fn copy(
            &self,
            _: &FileRef,
            _: &str,
            _: &str,
            _: Option<&str>,
        ) -> Result<(), TransportError> {
            Err(TransportError::Other("offline".into()))
        }
        async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
            None
        }
    }

    impl Transport for Offline {
        async fn pull(
            &self,
            _: &[(String, u64)],
            _: Option<&str>,
            _: &[String],
        ) -> Result<PullResponse, TransportError> {
            Err(TransportError::Other("offline".into()))
        }
        async fn push(&self, _: &PushRequest) -> Result<PushResponse, TransportError> {
            Err(TransportError::Other("offline".into()))
        }
        async fn forget(
            &self,
            _: &ForgetRequest,
        ) -> Option<Result<ForgetResponse, TransportError>> {
            None
        }
        type Files = Self;
        fn files(&self) -> Option<&Self> {
            None
        }
    }

    struct Quiet;

    impl Shell for Quiet {
        fn wall(&self) -> i64 {
            1_700_000_000_000
        }
        fn fill_random(&self, dest: &mut [u8]) {
            dest.fill(7);
        }
        fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
        fn on_received(&self, _: &[Received]) {}
        fn on_paused(&self, _: &[String]) {}
        fn on_full(&self, _: &[String]) {}
        fn warn(&self, _: &str) {}
        async fn before_merge(
            &self,
            _: i64,
        ) -> core::result::Result<(), crate::sync::shell::ShellError> {
            Ok(())
        }
        async fn pause_for_page(&self) {}
    }

    fn title(engine: &SyncEngine<Memory, Offline, Quiet>, id: &str) -> Option<Value> {
        let r = run(engine.storage.get(id)).ok().flatten()?;
        r.payload?.get("fields")?.get("title").cloned()
    }

    #[test]
    fn write_many_is_all_or_nothing() {
        let opts = Options {
            user_id: "u".into(),
            master_key: None,
            history_hold_ms: None,
            via: None,
        };
        let engine = run(SyncEngine::create(Memory::default(), Offline, Quiet, opts)).unwrap();
        let at = |id: &str| RecordRef {
            space_id: "u".into(),
            id: id.into(),
            key_id: "master".into(),
        };
        let refs = [at("a"), at("b")];
        let item = |title: &str| match json!({"type": "item", "t": "1", "fields": {"title": title}})
        {
            Value::Object(p) => p,
            _ => Obj::new(),
        };
        run(engine.write_many(&refs, |_, r| Ok(item(&r.id)), false)).unwrap();
        // The second record is too large: the first one's change isn't stored either, and the
        // error is the write's, not the storage's abort.
        let big = "x".repeat(MAX_PAYLOAD_BYTES);
        let res = run(engine.write_many(
            &refs,
            |_, r| Ok(item(if r.id == "a" { "a2" } else { &big })),
            false,
        ));
        assert!(
            matches!(res, Err(EngineError::RecordTooLarge { .. })),
            "{res:?}"
        );
        assert_eq!(
            [title(&engine, "a"), title(&engine, "b")],
            [Some(json!("a")), Some(json!("b"))]
        );
        // An error of `f` itself aborts it as well.
        let res = run(engine.write_many(
            &refs,
            |_, r| {
                if r.id == "b" {
                    Err(EngineError::Other("nope".into()))
                } else {
                    Ok(item("a3"))
                }
            },
            false,
        ));
        assert!(
            matches!(res, Err(EngineError::Other(ref m)) if m == "nope"),
            "{res:?}"
        );
        assert_eq!(title(&engine, "a"), Some(json!("a")));
        run(engine.write_many(&refs, |_, r| Ok(item(&format!("{}2", r.id))), false)).unwrap();
        assert_eq!(
            [title(&engine, "a"), title(&engine, "b")],
            [Some(json!("a2")), Some(json!("b2"))]
        );
    }

    fn engine() -> SyncEngine<Memory, Offline, Quiet> {
        started(Memory::default())
    }

    /// The app started over what's on the device.
    fn started(storage: Memory) -> SyncEngine<Memory, Offline, Quiet> {
        let opts = Options {
            user_id: "u".into(),
            master_key: None,
            history_hold_ms: None,
            via: None,
        };
        run(SyncEngine::create(storage, Offline, Quiet, opts)).unwrap()
    }

    /// The same, with the master key.
    fn unlocked(storage: Memory) -> SyncEngine<Memory, Offline, Quiet> {
        let engine = started(storage);
        engine.unlock(zeroize::Zeroizing::new([1; 32]));
        engine
    }

    fn put(engine: &SyncEngine<Memory, Offline, Quiet>, id: &str, value: &Value) -> Result<()> {
        let r = RecordRef {
            space_id: "u".into(),
            id: id.into(),
            key_id: "master".into(),
        };
        let p = value.as_object().cloned().unwrap_or_default();
        run(engine.write(&r, |_| Ok(p.clone())))
    }

    fn task(title: &str, deleted: Option<i64>) -> Value {
        json!({"type": "item", "t": "1", "fields": {"title": title, "deletedAt": deleted}})
    }

    /// The device filled up right behind the edit itself: it's saved, so the person isn't told
    /// that it wasn't (they'd add the same task again).
    #[test]
    fn an_edit_that_is_stored_does_not_fail_with_its_clock() {
        let engine = engine();
        engine.now();
        engine.storage.room.set(Some(1));
        put(&engine, "a", &task("a", None)).unwrap();
        assert_eq!(title(&engine, "a"), Some(json!("a")));
        let clock = || run(engine.storage.get_meta(meta::CLOCK)).unwrap();
        assert_ne!(clock(), engine.hlc_latest());
        // Nothing fits any more: that one isn't saved, and says so.
        put(&engine, "b", &task("b", None)).unwrap_err();
        assert_eq!(title(&engine, "b"), None);
        // With room again, the clock goes along with the next edit, also when it stood still.
        engine.storage.room.set(None);
        put(&engine, "b", &task("b", None)).unwrap();
        assert_eq!(clock(), engine.hlc_latest());
    }

    /// Another device's clock runs ahead, so this one's stamps only count on from there. Killed
    /// at any point of an edit, the app started again never hands out a stamp it stored before:
    /// a later edit with the same one is taken for the earlier one, and lost when the task moves
    /// (8nq2R9Xq).
    #[test]
    fn a_stamp_that_was_stored_is_not_issued_again_after_a_kill() {
        let mut stored = 0;
        // (Out of room after `writes` of them leaves on the device what a kill there leaves.)
        for writes in 0..4 {
            let engine = engine();
            let ahead = Hlc::new("zzzzzz")
                .unwrap()
                .now(u64::try_from(Quiet.wall()).unwrap() + 60_000);
            engine.hlc_receive(&ahead).unwrap();
            run(engine.save_clock()).unwrap();
            let t = engine.now();
            engine.storage.room.set(Some(writes));
            let edit = json!({"type": "item", "t": t, "fields": {"title": "a"}});
            let _ = put(&engine, "a", &edit);
            // (It opens on the full device too, and edits once there's room.)
            let again = started(engine.storage);
            again.storage.room.set(None);
            if again.storage.records.borrow().contains_key("a") {
                stored += 1;
                let next = again.now();
                assert!(next > t, "after {writes} writes: {next} again, stored {t}");
            }
        }
        assert!(stored > 0);
    }

    /// And when the clock couldn't be saved at that start, the device being full: with room again,
    /// it's on the device before the next edit is.
    #[test]
    fn a_clock_that_could_not_be_saved_at_the_start_goes_before_the_next_edit() {
        let mut stored = 0;
        for writes in 0..4 {
            let engine = engine();
            let ahead = Hlc::new("zzzzzz")
                .unwrap()
                .now(u64::try_from(Quiet.wall()).unwrap() + 60_000);
            engine.hlc_receive(&ahead).unwrap();
            run(engine.save_clock()).unwrap();
            engine.storage.room.set(Some(0));
            let engine = started(engine.storage);
            let t = engine.now();
            engine.storage.room.set(Some(writes));
            let edit = json!({"type": "item", "t": t, "fields": {"title": "a"}});
            let _ = put(&engine, "a", &edit);
            engine.storage.room.set(None);
            let again = started(engine.storage);
            if again.storage.records.borrow().contains_key("a") {
                stored += 1;
                let next = again.now();
                assert!(next > t, "after {writes} writes: {next} again, stored {t}");
            }
        }
        assert!(stored > 0);
    }

    /// The same for what a pull brings, killed before the clock is saved after it: what's edited
    /// next is stamped after it, or a move takes that for already synced.
    #[test]
    fn an_edit_after_a_pull_was_killed_is_stamped_after_what_it_brought() {
        let mut stored = 0;
        for writes in 0..4 {
            let engine = engine();
            engine.now();
            run(engine.save_clock()).unwrap();
            let theirs = Hlc::new("zzzzzz")
                .unwrap()
                .now(u64::try_from(Quiet.wall()).unwrap() + 60_000);
            let record = ServerRecord {
                space_id: "u".into(),
                id: "a".into(),
                key_id: "master".into(),
                seq: 1,
                ciphertext: Vec::new(),
                trashed: None,
            };
            let payload = json!({"type": "item", "t": theirs, "fields": {"title": "a"}});
            let mut ready = IndexMap::new();
            ready.insert("a".to_owned(), (record, payload.as_object().cloned()));
            engine.storage.room.set(Some(writes));
            let _ = run(engine.merge_stored(&ready));
            let again = started(engine.storage);
            again.storage.room.set(None);
            if again.storage.records.borrow().contains_key("a") {
                stored += 1;
                let next = again.now();
                assert!(
                    next > theirs,
                    "after {writes} writes: {next}, stored {theirs}"
                );
            }
        }
        assert!(stored > 0);
    }

    /// The same for changes from elsewhere brought to what a move here copied: `copy` (with what
    /// else is here) gets `changed`, and `brought` tells the record that has it.
    fn killed_while_bringing(
        copy: &[(&str, Value)],
        changed: impl Fn(&str) -> Value,
        brought: impl Fn(&Obj) -> bool,
    ) {
        let theirs = Hlc::new("zzzzzz")
            .unwrap()
            .now(u64::try_from(Quiet.wall()).unwrap() + 60_000);
        let mut stored = 0;
        for writes in 0..8 {
            let engine = unlocked(Memory::default());
            for (id, payload) in copy {
                let mut payload = payload.clone();
                payload["t"] = json!(engine.now());
                put(&engine, id, &payload).unwrap();
            }
            run(engine.add_rescued(vec![Rescued {
                id: "old".into(),
                space_id: "u".into(),
                key_id: "master".into(),
                payload: changed(&theirs).as_object().cloned().unwrap(),
                synced: None,
                at: 0.0,
                context: None,
                partial: Some(true),
                local: None,
                copies: None,
                restored: None,
            }]))
            .unwrap();
            engine.storage.room.set(Some(writes));
            let _ = run(crate::moved::rejoin_moved(&engine, None));
            let again = unlocked(engine.storage);
            again.storage.room.set(None);
            let records = again.storage.records.borrow();
            let there = records.values().filter_map(|r| r.payload.as_ref());
            // (A value brought over is stamped a step after both.)
            if let Some(there) = there.into_iter().find(|p| brought(p)) {
                stored += 1;
                let (newest, next) = (max_t(there).unwrap(), again.now());
                assert!(newest >= theirs);
                assert!(
                    next > newest,
                    "after {writes} writes: {next}, stored {newest}"
                );
            }
        }
        assert!(stored > 0);
    }

    #[test]
    fn an_edit_after_bringing_changes_to_a_moved_task_was_killed_is_stamped_after_them() {
        let copy = json!({"type": "item", "fields": {"title": "a", "formerIds": ["old"]}});
        killed_while_bringing(
            &[("new", copy)],
            |t| json!({"type": "item", "t": t, "fields": {"title": "b"}}),
            |p| p["fields"]["title"] == "b",
        );
    }

    #[test]
    fn an_edit_after_bringing_check_ins_to_a_moved_routine_was_killed_is_stamped_after_them() {
        let habit = json!({"type": "habit", "fields": {"title": "a", "formerIds": ["routine"]}});
        let prefs =
            json!({"type": "habitPrefs", "fields": {"habit": "new", "formerIds": ["routine"]}});
        killed_while_bringing(
            &[("new", habit), ("prefs", prefs)],
            |t| {
                let days = json!({"2023-11-14": {"t": t, "fields": {"count": 1}}});
                let fields = json!({"habit": "routine", "user": "u", "year": 2023, "days": days});
                json!({"type": "habitLog", "t": t, "fields": fields})
            },
            |p| p["type"] == "habitLog" && p["fields"]["habit"] == "new",
        );
    }

    /// And for a backup made on a device whose clock ran ahead.
    #[test]
    fn an_edit_after_a_restore_was_killed_is_stamped_after_the_backup() {
        let theirs = Hlc::new("zzzzzz")
            .unwrap()
            .now(u64::try_from(Quiet.wall()).unwrap() + 60_000);
        let other = unlocked(Memory::default());
        let task = json!({
            "type": "item", "schema": PAYLOAD_SCHEMA, "t": theirs, "ts": {}, "fields": {"title": "a", "order": "a0"}
        });
        put(&other, "a", &task).unwrap();
        let records = run(other.backup_records()).unwrap().records;
        let backup = BackupInfo {
            user_id: "u".into(),
            spaces: IndexMap::new(),
        };
        let mut stored = 0;
        for writes in 0..8 {
            let engine = unlocked(Memory::default());
            engine.now();
            run(engine.save_clock()).unwrap();
            engine.storage.room.set(Some(writes));
            let _ = run(engine.restore_backup(&records, &backup, &RestoreOptions::default()));
            let again = unlocked(engine.storage);
            again.storage.room.set(None);
            if again.storage.records.borrow().contains_key("a") {
                stored += 1;
                let next = again.now();
                assert!(
                    next > theirs,
                    "after {writes} writes: {next}, stored {theirs}"
                );
            }
        }
        assert!(stored > 0);
    }

    /// A backup's record whose stamps can't be read isn't stored: it would go out with the next
    /// sync, and no device could take it. The others come back.
    #[test]
    fn a_backups_record_that_cant_be_read_is_left_out() {
        let task = json!({
            "type": "item", "schema": PAYLOAD_SCHEMA, "t": "0000000rs000aa", "ts": {}, "fields": {"title": "a", "order": "a0"}
        });
        let backup = BackupInfo {
            user_id: "u".into(),
            spaces: IndexMap::new(),
        };
        for (name, value) in [
            ("type", json!("unheard-of")),
            ("t", json!("not a time")),
            ("fields", json!([])),
        ] {
            let other = unlocked(Memory::default());
            put(&other, "a", &task).unwrap();
            put(&other, "b", &task).unwrap();
            if let Some(b) = other.storage.records.borrow_mut().get_mut("b") {
                b.payload.as_mut().unwrap()[name] = value;
            }
            let records = run(other.backup_records()).unwrap().records;
            assert_eq!(records.len(), 2, "{name}");
            let engine = unlocked(Memory::default());
            let done = run(engine.restore_backup(&records, &backup, &RestoreOptions::default()));
            let done = done.unwrap();
            assert_eq!((done.restored, done.skipped), (1, 1), "{name}");
            let stored = engine.storage.records.borrow();
            assert_eq!(stored.keys().collect::<Vec<_>>(), ["a"], "{name}");
        }
    }

    /// A task taken out of the trash whose comments couldn't be marked with it: they still lose
    /// their trash mark with the next push, or the server would delete them for good.
    #[test]
    fn comments_that_could_not_follow_their_task_do_so_before_the_next_push() {
        let engine = engine();
        put(&engine, "a", &task("a", Some(5))).unwrap();
        let comment = json!({"type": "comment", "t": "1", "fields": {"item": "a"}});
        put(&engine, "c", &comment).unwrap();
        let synced = |r: &mut LocalRecord| r.dirty = false;
        engine
            .storage
            .records
            .borrow_mut()
            .values_mut()
            .for_each(synced);
        let dirty = || engine.storage.records.borrow()["c"].dirty;
        engine.storage.room.set(Some(1));
        put(&engine, "a", &task("a", None)).unwrap();
        assert!(!dirty());
        run(engine.trash_catch_up()).unwrap_err();
        engine.storage.room.set(None);
        // (Offline: the push itself fails or has nothing to send.)
        let _ = run(engine.push());
        assert!(dirty());
    }

    /// A task restored elsewhere takes its comments out of the trash, unless this user is known to
    /// be one who may only look at the list: a role not heard of yet may turn out to be another.
    #[test]
    fn comments_follow_a_task_restored_elsewhere_unless_the_list_can_only_be_viewed() {
        for (role, follows) in [
            (None, true),
            (Some("editor"), true),
            (Some("viewer"), false),
        ] {
            let engine = engine();
            let of = |id: &str, p: Value| LocalRecord {
                space_id: "l".into(),
                seq: 1,
                dirty: false,
                ..crate::repo::shown::new_record(id, "l", "l:1", p.as_object().unwrap()).unwrap()
            };
            let comment = json!({"type": "comment", "t": "1", "fields": {"item": "a"}});
            let mut records = engine.storage.records.borrow_mut();
            records.insert("a".into(), of("a", task("a", None)));
            records.insert("c".into(), of("c", comment));
            drop(records);
            if let Some(role) = role {
                let spaces = json!([{"id": "l", "kind": "list", "role": role, "members": 2}]);
                run(engine.storage.set_meta(meta::SPACES, &spaces.to_string())).unwrap();
            }
            let came = Received {
                space_id: "l".into(),
                id: "a".into(),
                before: task("a", Some(5)).as_object().cloned(),
                after: task("a", None).as_object().cloned().unwrap(),
                seq: Some(2),
            };
            run(engine.heal_trash_marks(&[(came, false)])).unwrap();
            let dirty = engine.storage.records.borrow()["c"].dirty;
            assert_eq!(dirty, follows, "{role:?}");
        }
    }
}
