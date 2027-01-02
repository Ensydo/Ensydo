//! Port of the sync loop of the TS core's `sync/engine.ts`: `sync`, `pull`, restarting after
//! a server restore, and the file checks.

use crate::js::truthy;
use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};
use std::future::poll_fn;
use std::pin::pin;
use std::rc::Rc;

use ensydo_types::js::Record;
use ensydo_types::protocol::{PullResponse, Purge, PurgedRecord, SpaceInfo, SpaceRole};
use serde::Deserialize;
use serde_json::Value;

use super::ahead::Ahead;
use super::deletions::older_than;
use super::{
    EngineError, FILE_CHECK_AFTER_MS, FileCheck, QueuedPurge, Result, SyncEngine, SyncRun, meta,
};
use crate::sync::shell::{Shell, SyncStatus};
use crate::sync::storage::{LocalRecord, Sent, StorageAdapter};
use crate::sync::transport::{FileRef, Transport};
use crate::view::inbox;

/// A queue entry of `META_SPACE_DELETE_LOG` (`{ id }`).
#[derive(Deserialize)]
pub(super) struct IdOnly {
    pub(super) id: String,
}

/// How often one sync starts over for a new sync epoch: a server restored once needs one.
const MAX_RESTARTS: u32 = 3;

/// How often one sync looks again for what a restore brought back and the server deleted for
/// good (`SyncEngine::revive`): once for most, more where it was brought back before.
const MAX_REVIVAL_ROUNDS: u32 = 8;

/// How often the push of one sync leaves copies that moves made meanwhile for the next round's look
/// (`SyncEngine::rejoin_before_push`). Then they go out as they are: one that takes this long, or
/// can't be finished (the device is full), must not keep changes from the server.
const MAX_LOOKS: u32 = 3;

/// Milliseconds as the `number` TS keeps them.
#[expect(
    clippy::cast_precision_loss,
    reason = "a time in ms is far below 2^53, as in JS"
)]
fn ms(n: i64) -> f64 {
    n as f64
}

/// `Date.parse` of an ISO 8601 date or date-time (`2024-05-01`, `2024-05-01T10:00:00.000Z`,
/// `…+02:00`): what `toISOString` writes. A time without an offset counts as UTC (JS: local
/// time; the shell's zone isn't the kernel's to know). Anything else is `None` (JS: `NaN`).
pub(crate) fn parse_iso_ms(s: &str) -> Option<f64> {
    let num = |a: usize, b: usize| -> Option<i64> {
        let part = s.get(a..b)?;
        if part.bytes().all(|c| c.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    let at = |i: usize| s.as_bytes().get(i).copied();
    let (y, m, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    if at(4) != Some(b'-')
        || at(7) != Some(b'-')
        || !(1..=12).contains(&m)
        || !(1..=31).contains(&d)
    {
        return None;
    }
    let (mut h, mut mi, mut sec, mut milli, mut offset) = (0, 0, 0, 0, 0);
    let mut i = 10;
    if at(i) == Some(b'T') {
        h = num(11, 13)?;
        if at(13) != Some(b':') {
            return None;
        }
        mi = num(14, 16)?;
        i = 16;
        if at(i) == Some(b':') {
            sec = num(17, 19)?;
            i = 19;
            if at(i) == Some(b'.') {
                let digits = s.get(20..)?.bytes().take_while(u8::is_ascii_digit).count();
                if digits == 0 {
                    return None;
                }
                let three = format!("{:0<3}", s.get(20..20 + digits.min(3))?);
                milli = three.parse().ok()?;
                i = 20 + digits;
            }
        }
        if h > 24 || mi > 59 || sec > 59 || (h == 24 && (mi, sec, milli) != (0, 0, 0)) {
            return None;
        }
        match at(i) {
            Some(b'Z') if i + 1 == s.len() => {}
            Some(sign @ (b'+' | b'-')) => {
                let (oh, om) = (num(i + 1, i + 3)?, num(i + 4, i + 6)?);
                if at(i + 3) != Some(b':') || i + 6 != s.len() {
                    return None;
                }
                offset = (oh * 60 + om) * if sign == b'+' { 1 } else { -1 };
            }
            None => {}
            Some(_) => return None,
        }
    } else if i != s.len() {
        return None;
    }
    // Days since 1970-01-01 (the proleptic Gregorian calendar).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(ms((days * 86_400 + h * 3600 + mi * 60 + sec) * 1000
        + milli
        - offset * 60_000))
}

/// A sync run ending (`finally { this.running = undefined }`): no longer the running one, and
/// the calls that joined it are let go.
struct RunEnds<'a, St, T, Sh> {
    engine: &'a SyncEngine<St, T, Sh>,
    run: &'a Rc<SyncRun>,
}

impl<St, T, Sh> Drop for RunEnds<'_, St, T, Sh> {
    fn drop(&mut self) {
        self.engine.state.borrow_mut().running = None;
        // Dropped before it got to its end: no call that joined it may read it as synced.
        if !self.run.ended.get() {
            *self.run.failed.borrow_mut() =
                Some(EngineError::Other("the sync was cancelled".into()));
        }
        self.run.done.open();
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `sync`: pulls, then pushes until nothing is left. Calls during a sync fold into one
    /// follow-up run: they wait for the running one and get what it ended with, its error too
    /// (TS hands them its `running` promise).
    ///
    /// # Errors
    /// [`EngineError::Locked`] without a master key, or what a pull or push fails with.
    pub async fn sync(&self) -> Result<()> {
        let joined = self.st().running.clone();
        if let Some(run) = joined {
            self.st().again = true;
            run.done.wait().await;
            return run.failed.borrow().clone().map_or(Ok(()), Err);
        }
        if self.locked() {
            return Err(EngineError::Locked);
        }
        let run = Rc::new(SyncRun::default());
        run.done.shut();
        self.st().running = Some(run.clone());
        // Done however it ends (dropped too): the calls that joined it go on.
        let _ending = RunEnds {
            engine: self,
            run: &run,
        };
        self.shell.on_status(SyncStatus::Syncing, None);
        let result = self.sync_rounds().await;
        run.ended.set(true);
        match result {
            Ok(()) => {
                self.shell.on_status(SyncStatus::Idle, None);
                Ok(())
            }
            Err(err) => {
                self.shell.on_failed(&err);
                *run.failed.borrow_mut() = Some(err.clone());
                Err(err)
            }
        }
    }

    /// The body of `sync`'s run: rounds of pull and push while something asks for another.
    async fn sync_rounds(&self) -> Result<()> {
        {
            let mut st = self.st();
            st.paused_spaces.clear();
            st.held_purges.clear();
            st.full_spaces.clear();
        }
        self.personal_rekeyed().await?;
        // Before the pull, which may bring that such a list is gone. It only tidies up: where the
        // device refuses it (it's full), it's left for the next sync.
        let _ = self.unmark_viewed().await;
        self.pull_left_out().await?;
        let mut restarts = 0;
        let mut revivals = 0;
        let mut looks = 0;
        let mut let_ins = 0;
        let mut inbox_named = false;
        loop {
            self.st().again = false;
            self.settle_reviving().await?;
            self.pull(&mut restarts).await?;
            self.drop_pushed_away().await?;
            // Key records moved to their keyed IDs: once more, so what waited for them is read
            // (a first pull stores them under the old IDs, where keyFor doesn't look).
            let lists_moved = self.rekey_lists().await?;
            if self.rekey_received().await? || lists_moved {
                self.st().again = true;
            }
            let inbox_waits = self.settle_inbox().await?;
            self.revive().await?;
            let waiting = self.st().to_revive.len();
            Box::pin(crate::repo::trash::drop_taken_back(self)).await?;
            let cut = std::mem::take(&mut self.st().cut_moves);
            if !cut.is_empty() {
                self.finish_cut_moves(Some(&cut)).await;
            }
            // (Where that failed, what's left is for the next sync, not another round of this one.)
            let failed = if self.rejoin_before_push(looks < MAX_LOOKS).await? {
                0
            } else {
                self.st().moves_to_check.len()
            };
            self.push().await?;
            // (Counted by itself: not every copy names what it came from.)
            if std::mem::take(&mut self.st().copies_wait) {
                looks += 1;
                self.st().again = true;
            }
            // The Inbox made here is on the server now: once more, to name it in the settings.
            if inbox_waits && !inbox_named {
                inbox_named = true;
                self.st().again = true;
            }
            // Written here while its record was brought over, or found purged by the push: once
            // more, so those changes go where it went.
            if self.st().moves_to_check.len() > failed {
                self.st().again = true;
            }
            // What the push found deleted for good and a restore brought goes out under its new
            // ID; what's left after that many rounds, or only waits for a habit that didn't get
            // there, with the next sync.
            if self.st().to_revive.len() > waiting && revivals < MAX_REVIVAL_ROUNDS {
                revivals += 1;
                self.st().again = true;
            }
            if let_ins < MAX_LOOKS && self.let_in_freed().await? {
                let_ins += 1;
            }
            if !self.st().again {
                break;
            }
        }
        self.drop_carried_texts().await?;
        let (paused, full, refused) = {
            let st = self.st();
            (
                st.paused_spaces.iter().cloned().collect::<Vec<_>>(),
                st.full_spaces.iter().cloned().collect::<Vec<_>>(),
                st.refused.len() + st.refused_purges.len() + st.refused_spaces.len(),
            )
        };
        self.shell.on_paused(&paused);
        self.shell.on_full(&full);
        self.shell.on_refused(refused);
        Ok(())
    }

    /// `hasChangesToPush`: whether a sync would push something: edits, history, purges or list
    /// deletions made here. Not records of lists the last sync found paused or full, nor of
    /// lists the user may only view (`push_targets`), nor history it holds back still.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn has_changes_to_push(&self) -> Result<bool> {
        self.history_written().await?;
        if !self.queue::<Value>(meta::PURGES).await?.is_empty()
            || !self.queue::<Value>(meta::SPACE_DELETES).await?.is_empty()
        {
            return Ok(true);
        }
        let now = self.wall();
        let dirty = self.storage.dirty().await?;
        let targets = self.push_targets(&dirty).await?;
        let (flush_next, hold) = (self.st().flush_next, self.history_hold_ms());
        for r in &dirty {
            if self.held(&r.space_id) {
                continue;
            }
            // Not records in a list the user may only view; a sync settles the unsure ones.
            if !targets.writable(&r.space_id) && !targets.unsure.contains(&r.space_id) {
                continue;
            }
            let unflushed_log = r.seq == 0
                && !flush_next
                && r.payload
                    .as_ref()
                    .and_then(|p| p.get("type"))
                    .and_then(Value::as_str)
                    == Some("log");
            let ripe = match (&r.payload, unflushed_log) {
                (Some(p), true) => crate::history::chunk_ripe(p, now, hold),
                _ => false,
            };
            if !unflushed_log || ripe {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `pull`: pulls every page the server has, merging each in and dropping spaces that are gone.
    /// `restarts`: how often this sync started over for a new epoch.
    async fn pull(&self, restarts: &mut u32) -> Result<()> {
        let mut cursors: Record<u64> = match self.storage.get_meta(meta::CURSORS).await? {
            Some(saved) if !saved.is_empty() => serde_json::from_str(&saved)?,
            _ => Record::default(),
        };
        let mut known: Vec<String> = cursors.0.iter().map(|(k, _)| k.clone()).collect();
        let mut epoch = self.storage.get_meta(meta::EPOCH).await?;
        {
            // (The epoch is stored before a page's records: without one, none ever came. One that
            // broke off isn't a first one any more.)
            let mut st = self.st();
            st.first_pull = epoch.is_none() && cursors.0.is_empty();
            st.trash_unsure.clear();
            st.start_over.clear();
        }
        let new_here = epoch.is_none() && cursors.0.is_empty();
        let mut unknown = self.unknown_spaces(&cursors).await?;
        let mut spaces: Vec<String>;
        let mut started_over = false;
        // The highest cursor seen per space: a page that says there's more moves one on.
        let mut reached: BTreeMap<String, u64> = cursors.0.iter().cloned().collect_map();
        // The page after the one in hand, asked for while that one was applied.
        let mut ahead: Option<PullResponse> = None;
        // Purged on the pages before, while a list waits for the last one (`waiting`).
        let mut purged_before: Vec<PurgedRecord> = Vec::new();
        loop {
            let mut page = match ahead.take() {
                Some(page) => page,
                None => {
                    // With the first page, before anything is merged: also after starting over,
                    // when there's nothing left to ask about.
                    let unheard = self.unheard_pushes().await?;
                    self.transport()
                        .pull(&cursors.0, epoch.as_deref(), &unheard)
                        .await?
                }
            };
            if page.trash == Some(true) {
                self.st().server_marks = true;
            }
            // A server that names no epoch: the next pull would look like a first one too.
            if page.epoch.as_ref().is_none_or(String::is_empty) || page.restart.is_some() {
                self.st().first_pull = false;
            }
            if page.restart.is_some() && !started_over {
                // Same epoch, but the server is behind this device: start over, this device only.
                started_over = true;
                unknown = None;
                known = self.restart(&page.spaces, false).await?;
                cursors = Record::default();
                reached.clear();
                continue;
            }
            if let Some(new_epoch) = page.epoch.as_ref().filter(|e| !e.is_empty())
                && epoch.as_ref() != Some(new_epoch)
            {
                // The first epoch this device hears of: its cursors are from it (servers had
                // one all along, they just didn't say). A new one: the database went back
                // in time.
                let restarted = epoch.is_some();
                if restarted {
                    self.st().first_pull = false;
                    if *restarts >= MAX_RESTARTS {
                        return Err(EngineError::Other("The server keeps starting over".into()));
                    }
                    *restarts += 1;
                    unknown = None;
                    known = self.restart(&page.spaces, true).await?;
                    cursors = Record::default();
                    reached.clear();
                }
                epoch = Some(new_epoch.clone());
                self.storage.set_meta(meta::EPOCH, new_epoch).await?;
                // That page answered cursors from before: ask again from the start.
                if restarted {
                    continue;
                }
            }
            for pushed in &std::mem::take(&mut page.pushed) {
                self.take_pushed(pushed, &page.records).await?;
            }
            spaces = page.spaces.iter().map(|s| s.id.clone()).collect();
            // Its cursor stays till then, so one that breaks off before finds it gone again.
            let waiting = if page.more {
                self.restored_waiting(&known, &page.spaces).await?
            } else {
                Vec::new()
            };
            for s in &waiting {
                let at = cursors.get(&s.id).copied().unwrap_or(0);
                page.cursors.insert(s.id.clone(), at);
            }
            let purged = if waiting.is_empty() {
                Vec::new()
            } else {
                page.purged.clone()
            };
            let (more, next) = (page.more, page.cursors.clone());
            let mut moved_on = false;
            for (space, cursor) in &next.0 {
                let had = reached.entry(space.clone()).or_default();
                if *cursor > *had {
                    *had = *cursor;
                    moved_on = true;
                }
            }
            let apply = self.apply_page(page, &known, &waiting, &purged_before);
            if more && moved_on {
                // The next page comes in while this one is applied: a new device has dozens, each
                // a round trip. It's looked at once this one is stored, its cursors too; until
                // then it's nothing but an answer (one that broke off: asked for again next time).
                let mut after = Ahead::new(self.transport().pull(&next.0, epoch.as_deref(), &[]));
                let mut apply = pin!(apply);
                poll_fn(|cx| {
                    // First, so it's under way before the work here begins.
                    after.start(cx);
                    apply.as_mut().poll(cx)
                })
                .await?;
                ahead = Some(poll_fn(|cx| after.poll(cx)).await?);
            } else {
                apply.await?;
            }
            purged_before.extend(purged);
            cursors = next;
            known = cursors.0.iter().map(|(k, _)| k.clone()).collect();
            if !more {
                break;
            }
            if !moved_on {
                return Err(EngineError::Other(
                    "The server says there is more, but sends nothing new".into(),
                ));
            }
        }
        if let Some(unknown) = &unknown {
            let gone: Vec<&String> = unknown.iter().filter(|id| !spaces.contains(id)).collect();
            if !gone.is_empty() {
                self.history_written().await?;
            }
            for id in gone {
                self.drop_space(id, true).await?;
            }
        }
        if new_here || unknown.is_some() {
            self.storage.set_meta(meta::UNKNOWN_CLEARED, "1").await?;
        }
        self.storage.set_meta(meta::PULLED, "1").await?;
        // Deletions queued for spaces the user isn't in (any more) can't go out, and needn't.
        self.unqueue_deletions(|space| !spaces.iter().any(|s| s == space))
            .await?;
        self.retry_pending().await?;
        Ok(())
    }

    /// Before a pull: the spaces with records here that this device has no cursor for (it doesn't
    /// know them), though the server had them. An app that ended during its first pull of a list
    /// left it so (since AfgZ1ESQ a list is known before its records come). Those that a whole
    /// pull doesn't name either went meanwhile and are dropped, once for each device.
    ///
    /// A seq says that the server had them: the server's own of this epoch, as starting over
    /// takes them all back (`restart`, after which nothing is dropped here). A list that was
    /// never pushed has none. `None`: looked already, or nothing was pulled in full yet.
    async fn unknown_spaces(&self, cursors: &Record<u64>) -> Result<Option<BTreeSet<String>>> {
        if cursors.0.is_empty()
            || self
                .storage
                .get_meta(meta::UNKNOWN_CLEARED)
                .await?
                .is_some_and(|s| !s.is_empty())
        {
            return Ok(None);
        }
        let me = self.personal_space();
        let had = self.storage.all().await?.into_iter();
        Ok(Some(
            had.filter(|r| r.seq > 0 && r.space_id != me && cursors.get(&r.space_id).is_none())
                .map(|r| r.space_id)
                .collect_set(),
        ))
    }

    /// What a pulled page brings, stored: its records, purges and spaces, and last its cursors
    /// (one that breaks off before is pulled again). `known`: the spaces this device had cursors
    /// for. `waiting`: lists that are gone but wait for the last page (`restored_waiting`), with
    /// what the pages before said was purged (`purged_before`).
    async fn apply_page(
        &self,
        mut page: PullResponse,
        known: &[String],
        waiting: &[SpaceInfo],
        purged_before: &[PurgedRecord],
    ) -> Result<()> {
        let (began, held) = (self.wall(), self.st().held_ms);
        // Records of a space it doesn't list are none of this user's: a list nobody names the
        // owner of counts as made here.
        let listed: BTreeSet<&String> = page.spaces.iter().map(|s| &s.id).collect_set();
        (page.records)
            .retain(|r| r.space_id == self.personal_space() || listed.contains(&r.space_id));
        // Known before its first records are stored, so an app that ends before the cursors are
        // still knows the space at its next start (AfgZ1ESQ).
        let new: BTreeSet<&String> = page
            .records
            .iter()
            .map(|r| &r.space_id)
            .filter(|id| *id != self.personal_space() && !known.contains(id))
            .collect_set();
        self.know_spaces(&new.into_iter().cloned().collect::<Vec<_>>())
            .await?;
        self.name_spaces(&page.spaces).await?;
        self.receive(&page.records).await?;
        let purges = self.drop_purged(&page.purged).await?;
        self.log_purges(&purges).await?;
        let held_since = self.st().held_ms - held;
        let applied = (ms(self.wall() - began) - held_since).max(0.0);
        {
            let mut st = self.st();
            let p = &mut st.pulled;
            p.pages += 1;
            if page.records.is_empty() {
                p.empty += 1;
            }
            p.records += u64::try_from(page.records.len()).unwrap_or(u64::MAX);
            p.apply_ms += applied;
            p.apply_max_ms = p.apply_max_ms.max(applied);
        }
        // Every page lists all the spaces the user is in. One this device knew (had a cursor
        // for) and that's gone now was deleted, or the user left or was removed: dropped
        // before this page's cursors, which no longer name it, are saved. So a pull that
        // breaks off on a later page, or a drop that fails, still finds it gone next time
        // (0pTdpHbX), or pulls it from the start if the user is in it again. Owned ones were
        // deleted (an owner can't leave): remembered in case a restore brings them back.
        let spaces: Vec<String> = page.spaces.iter().map(|s| s.id.clone()).collect();
        let gone: Vec<String> = known
            .iter()
            .filter(|id| !spaces.contains(id) && !waiting.iter().any(|s| s.id == **id))
            .cloned()
            .collect();
        if !gone.is_empty() {
            let owned: BTreeSet<String> = self
                .spaces()
                .await?
                .into_iter()
                .filter(|s| s.role == SpaceRole::Owner)
                .map(|s| s.id)
                .collect_set();
            // History still to be written would make a record in a list that's gone, which the
            // server refuses the whole push for.
            self.history_written().await?;
            let purged = [purged_before, &page.purged].concat();
            self.bring_back_restored(&gone, &page.spaces, &purged)
                .await?;
            for id in &gone {
                self.drop_space(id, true).await?;
            }
            let deleted: Vec<String> = gone.into_iter().filter(|id| owned.contains(id)).collect();
            self.log_space_deletes(&deleted).await?;
        }
        // A list this user could only view and may edit again: what was kept for it goes there now
        // (`rejoin_moved`), before the push deletes what it was kept of.
        let editable = |s: &SpaceInfo| s.role != SpaceRole::Viewer;
        let before = self.spaces().await?;
        if before
            .iter()
            .any(|was| !editable(was) && page.spaces.iter().any(|s| s.id == was.id && editable(s)))
        {
            let kept = crate::moved::rescued_ids(&self.rescued().await?);
            self.look_at_moves(&kept).await?;
        }
        self.store_spaces(&[&page.spaces, waiting].concat(), inbox::UNSURE)
            .await?;
        self.note_named_inbox().await?;
        // A server without the tag (rolled back) must not leave an old one behind.
        self.storage
            .set_meta(meta::SHARES, &serde_json::to_string(&page.shares)?)
            .await?;
        // Never back down: a server that says an older generation would keep a silent key
        // swap in reserve for every pin made meanwhile.
        let identity = page.identity.unwrap_or(1).max(self.identity_epoch().await?);
        self.storage
            .set_meta(meta::IDENTITY, &identity.to_string())
            .await?;
        // The server returns a cursor for every space the user is in; spaces left drop out.
        let mut cursors = page.cursors;
        for id in &self.st().start_over {
            if cursors.get(id).is_some() {
                cursors.insert(id.clone(), 0);
            }
        }
        self.storage
            .set_meta(meta::CURSORS, &serde_json::to_string(&cursors)?)
            .await?;
        Ok(())
    }

    /// `restart`: the server's database went back in time (a restored dump, docs/architecture.md
    /// "Sync epoch"): its seqs and the cursors here no longer match. Every record here starts
    /// over at seq 0 and dirty, so the next pull merges the server's version in (by the fields'
    /// HLC times, not the old synced base, which the server's older text would undo) and what the
    /// server lost or has older goes out again; what's the same comes out clean. Spaces the
    /// server doesn't list: kept here (pushed again, which creates them) where this user owned
    /// them, else dropped (their owner pushes them again). Returns the spaces that a pull may
    /// drop as gone (none).
    async fn restart(&self, listed: &[SpaceInfo], new_epoch: bool) -> Result<Vec<String>> {
        // Deleted for good, by the log, and still here: `keep_until_pulled` left them, here or in
        // another tab. Queued again below, so they go now; what was changed in them is kept.
        let logged = self.deletion_log::<Purge>(meta::PURGE_LOG).await?;
        let logged: Vec<PurgedRecord> = logged
            .into_iter()
            .map(|p| PurgedRecord {
                space_id: p.space_id,
                id: p.id,
                seq: 0,
            })
            .collect();
        self.drop_purged(&logged).await?;
        let before = self.spaces().await?;
        let now: BTreeSet<&str> = listed.iter().map(|s| s.id.as_str()).collect_set();
        // What was changed in them here and never synced is kept (Rescued), as with any drop the
        // server's word makes.
        for s in &before {
            if !now.contains(s.id.as_str()) && s.role != SpaceRole::Owner {
                self.drop_space(&s.id, true).await?;
            }
        }
        // Seen (and looked) marks hold seqs of the old history, above the new one's
        // (zDck8KMp): deleted for good, here and on the server, so news below them isn't taken
        // as seen. The new epoch's marks get other IDs (seenRecordId). Not on a restart within
        // an epoch: its marks would keep their IDs.
        if new_epoch {
            let seen: Vec<String> = self
                .storage
                .all()
                .await?
                .into_iter()
                .filter(|r| {
                    matches!(
                        r.payload
                            .as_ref()
                            .and_then(|p| p.get("type"))
                            .and_then(Value::as_str),
                        Some("seen" | "looked")
                    )
                })
                .map(|r| r.id)
                .collect();
            if !seen.is_empty() {
                self.purge(&seen, &[], &[]).await?;
            }
        }
        crate::repo::items::restart_cut_moves(self).await?;
        let ids: Vec<String> = self
            .storage
            .all()
            .await?
            .into_iter()
            .map(|r| r.id)
            .collect();
        self.storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, _id: &str| {
                Ok(cur.map(|cur| LocalRecord {
                    seq: 0,
                    synced: None,
                    sent: vec![Sent::elsewhere()],
                    dirty: cur.payload.is_some() || cur.dirty,
                    rev: cur.rev + 1,
                    ..cur
                }))
            })
            .await?;
        self.storage.set_meta(meta::CURSORS, "{}").await?;
        self.storage.set_meta(meta::MADE_TWICE, "[]").await?;
        // The dump still has what was deleted for good since: queue it all again, so the pull
        // leaves it out and the next push deletes it once more (refused ones are just dropped).
        let purges = self.deletion_log::<Purge>(meta::PURGE_LOG).await?;
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            let queued: BTreeSet<String> = queue.iter().map(|p| p.purge.id.clone()).collect_set();
            for p in &mut queue {
                p.restored = true;
                // Its numbers start over: none of the new ones is known to be the undone copy.
                if p.undone.is_some() {
                    p.purge.base_seq = Some(older_than(0));
                }
            }
            queue.extend(
                purges
                    .iter()
                    .filter(|p| !queued.contains(&p.id))
                    .map(|p| QueuedPurge {
                        purge: Purge {
                            space_id: p.space_id.clone(),
                            id: p.id.clone(),
                            base_seq: None,
                        },
                        copies: None,
                        joined: Vec::new(),
                        restored: true,
                        undone: None,
                        unsent: false,
                        trashed: None,
                        gone_with: None,
                        left: false,
                    }),
            );
            queue
        })
        .await?;
        let deletes: Vec<String> = self
            .deletion_log::<IdOnly>(meta::SPACE_DELETE_LOG)
            .await?
            .into_iter()
            .map(|d| d.id)
            .collect();
        self.update_queue::<String>(meta::SPACE_DELETES, |mut queue| {
            let more: Vec<String> = deletes
                .iter()
                .filter(|id| !queue.contains(id))
                .cloned()
                .collect();
            queue.extend(more);
            queue
        })
        .await?;
        // Legacy derived IDs the dump may have again come in the full pull and are moved and
        // forgotten once more, at the seqs it has now; so are its tombstones under them.
        self.storage.set_meta(meta::FORGETS, "[]").await?;
        self.storage.set_meta(meta::FORGET_TOMBSTONES, "1").await?;
        // The dump has no row for files uploaded since: they 404 until a device uploads them
        // again.
        self.storage
            .set_meta(meta::FILES_AFTER_RESTART, "1")
            .await?;
        // The server's reminder schedule is the dump's: upload it again (gP07sTwa).
        self.storage.set_meta(meta::REMINDERS_UPLOADED, "").await?;
        Ok(Vec::new())
    }

    /// `epoch`: the server's sync epoch this device's seqs belong to; `None` before it heard of
    /// one.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn epoch(&self) -> Result<Option<String>> {
        Ok(self
            .storage
            .get_meta(meta::EPOCH)
            .await?
            .filter(|e| !e.is_empty()))
    }

    /// `filesAfterRestart`: whether attachments may be missing on the server since a restart
    /// (`restoreFiles`, repo.ts).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn files_after_restart(&self) -> Result<bool> {
        Ok(self
            .storage
            .get_meta(meta::FILES_AFTER_RESTART)
            .await?
            .as_deref()
            == Some("1"))
    }

    /// `filesRestored`: the attachments `restoreFiles` could upload are back on the server.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn files_restored(&self) -> Result<()> {
        self.storage.set_meta(meta::FILES_AFTER_RESTART, "").await?;
        Ok(())
    }

    /// `filesToCheck`: files whose record reached the server late, to look for there
    /// (`META_FILES_TO_CHECK`).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn files_to_check(&self) -> Result<Vec<FileCheck>> {
        let mut files = self.queue::<FileCheck>(meta::FILES_TO_CHECK).await?;
        files.retain(|f| !f.give);
        Ok(files)
    }

    /// `filesChecked`: these files were looked for (`restoreFiles`): off the list, but for one
    /// that is to be given to its record since.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn files_checked(&self, files: &[FileRef]) -> Result<()> {
        self.update_queue::<FileCheck>(meta::FILES_TO_CHECK, |queue| {
            queue
                .into_iter()
                .filter(|f| f.give || !files.contains(&f.file))
                .collect()
        })
        .await
    }

    /// These files were looked for, but the server hasn't got their record: from now on they wait
    /// for it ([`FileCheck::since`]), if they don't yet.
    ///
    /// # Errors
    /// When storage fails.
    pub(crate) async fn files_wait(&self, files: &[FileRef]) -> Result<()> {
        if files.is_empty() {
            return Ok(());
        }
        self.update_queue::<FileCheck>(meta::FILES_TO_CHECK, |mut queue| {
            for f in &mut queue {
                if !f.give && files.contains(&f.file) {
                    f.since.get_or_insert(self.wall());
                }
            }
            queue
        })
        .await
    }

    /// `checkFilesOf`: after a push the server took: the files of records it got for the first
    /// time whose attachments were added a while ago (`FILE_CHECK_AFTER_MS`). Uploaded before
    /// their record, they were on the server without one all that time (a refused or paused
    /// push, a list at its quota, an app too old to sync) and its cleanup may have deleted them
    /// (hlkvLLvN).
    pub(crate) async fn check_files_of(&self, pushed: &[LocalRecord]) -> Result<()> {
        let before = ms(self.wall()) - FILE_CHECK_AFTER_MS;
        let mut checks: Vec<FileCheck> = Vec::new();
        for r in pushed {
            let Some(p) = &r.payload else { continue };
            if r.seq != 0
                || !matches!(
                    p.get("type").and_then(Value::as_str),
                    Some("item" | "comment")
                )
            {
                continue;
            }
            let attachments = p
                .get("fields")
                .and_then(|f| f.get("attachments"))
                .and_then(Value::as_object);
            for (id, att) in attachments.into_iter().flatten() {
                let a = att.get("fields");
                let added = a
                    .and_then(|a| a.get("addedAt"))
                    .and_then(Value::as_str)
                    .and_then(parse_iso_ms);
                let deleted = truthy(a.and_then(|a| a.get("deletedAt")));
                if !deleted && !added.is_some_and(|added| added > before) {
                    checks.push(FileCheck {
                        file: FileRef {
                            space: r.space_id.clone(),
                            id: id.clone(),
                        },
                        item: r.id.clone(),
                        since: None,
                        give: false,
                    });
                }
            }
        }
        self.look_for_files(checks).await
    }

    /// Puts files on the list to look for ([`SyncEngine::files_to_check`]).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn look_for_files(&self, checks: Vec<FileCheck>) -> Result<()> {
        if checks.is_empty() {
            return Ok(());
        }
        self.update_queue::<FileCheck>(meta::FILES_TO_CHECK, |queue| {
            // (One still to be given to this record: looked for once it was.)
            let (giving, rest): (Vec<FileCheck>, Vec<FileCheck>) = queue
                .into_iter()
                .filter(|f| {
                    !checks
                        .iter()
                        .any(|c| c.file == f.file && !(f.give && f.item == c.item))
                })
                .partition(|f| f.give);
            let new = checks
                .iter()
                .filter(|c| !giving.iter().any(|f| f.file == c.file))
                .cloned();
            let mut next = rest;
            next.extend(new);
            next.extend(giving.iter().cloned());
            next
        })
        .await
    }

    /// Names a page's spaces in `meta::SPACES` before its records are stored, so whoever reads a
    /// list's record knows whose the list is. Those named before keep their role here, and those
    /// gone stay, until the page is in (`apply_page` compares with them).
    async fn name_spaces(&self, listed: &[SpaceInfo]) -> Result<()> {
        let mut next = self.spaces().await?;
        for s in listed {
            match next.iter_mut().find(|had| had.id == s.id) {
                Some(had) => had.members = s.members,
                None => next.push(s.clone()),
            }
        }
        // (A new device's first sync says which list is the Inbox once it's through.)
        self.store_spaces(&next, inbox::UNSURE).await
    }

    /// `knowSpaces`: gives spaces without a cursor one at 0 (the same pull as none): a list this
    /// push made on the server is then known to the next pull, which drops it should it be
    /// deleted before (0pTdpHbX).
    pub(crate) async fn know_spaces(&self, ids: &[String]) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        // JSON.parse throwing inside the update: kept and returned after it (the callback can't).
        let mut failed: Option<EngineError> = None;
        self.storage
            .update_meta(meta::CURSORS, &mut |saved| {
                failed = None;
                let mut cursors: Record<u64> = match saved.as_deref() {
                    Some(s) if !s.is_empty() => match serde_json::from_str(s) {
                        Ok(cursors) => cursors,
                        Err(e) => {
                            failed = Some(e.into());
                            return None;
                        }
                    },
                    _ => Record::default(),
                };
                let added: Vec<&String> =
                    ids.iter().filter(|id| cursors.get(id).is_none()).collect();
                if added.is_empty() {
                    return None;
                }
                for id in added {
                    cursors.insert(id.clone(), 0);
                }
                match serde_json::to_string(&cursors) {
                    Ok(next) => Some(next),
                    Err(e) => {
                        failed = Some(e.into());
                        None
                    }
                }
            })
            .await?;
        failed.map_or(Ok(()), Err)
    }
}

#[cfg(test)]
mod tests {
    use super::parse_iso_ms;

    #[test]
    fn parses_iso_as_date_parse() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00.000Z"), Some(0.0));
        assert_eq!(parse_iso_ms("2024-05-01"), Some(1_714_521_600_000.0));
        assert_eq!(
            parse_iso_ms("2024-05-01T10:00:00.123Z"),
            Some(1_714_557_600_123.0)
        );
        assert_eq!(
            parse_iso_ms("2024-05-01T12:00+02:00"),
            Some(1_714_557_600_000.0)
        );
        for west_or_half in ["2024-05-01T06:30-03:30", "2024-05-01T15:30:00+05:30"] {
            assert_eq!(parse_iso_ms(west_or_half), Some(1_714_557_600_000.0));
        }
        for not_iso in ["2024-05-01T10:00+02.00", "2024-05-01T10:00+02:00x"] {
            assert_eq!(parse_iso_ms(not_iso), None);
        }
        assert_eq!(
            parse_iso_ms("2024-05-01T24:00:00Z"),
            Some(1_714_608_000_000.0)
        );
        assert_eq!(parse_iso_ms("2024-05-01T24:01:00Z"), None);
        assert_eq!(parse_iso_ms("2024-13-01"), None);
        assert_eq!(parse_iso_ms("nope"), None);
        assert_eq!(parse_iso_ms(""), None);
    }
}
