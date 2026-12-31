//! Port of the push side of the TS core's `sync/engine.ts`: `push`, forgetting records moved
//! off legacy IDs, choosing and encrypting what goes out, and handling the server's answer.

use crate::sorted::{CollectSorted as _, sort_shared};
use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::{
    Accepted, ForgetRecord, ForgetRequest, MAX_CIPHERTEXT_BYTES, MAX_PAYLOAD_BYTES,
    MAX_PULL_PUSHED, MAX_PUSH_BYTES, MAX_PUSH_RECORDS, PushRecord, PushRequest, Pushed,
    ServerRecord, SpaceRole,
};
use indexmap::{IndexMap, IndexSet};
use serde_json::Value;

use super::deletions::older_than;
use super::{
    EngineError, Forget, MAX_PUSH_ROUNDS, MoveBase, QueuedPurge, Result, SyncEngine, meta,
    parse_key_id,
};
use crate::js::stringify_fields;
use crate::merge::{Obj, Strategy, fields_merged_by, filled, merge_base, time_of};
use crate::moved::changed_since;
use crate::record_crypto::{RecordAddress, encrypt_json};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, Sent, StorageAdapter};
use crate::sync::transport::{Transport, TransportError};
use crate::sync::trash_mark::{in_trash, trash_mark, trash_parent_id, trashed_anew};

/// How many refused records are set aside at most ([`SyncEngine::push_or_split`]).
pub(super) const MAX_REFUSED: usize = 10;
/// How many versions sent without an answer are kept of a record ([`SyncEngine::sent_base`]).
const MAX_UNANSWERED: usize = 32;
/// How many of them are kept with the record for the next start (`LocalRecord::sent`), and how
/// long they are together at most. A pull goes before each push and empties them if the server has
/// anything newer, so there's rarely more than one.
const MAX_SENT: usize = 8;
const MAX_SENT_BYTES: usize = 256 * 1024;
/// How long a refused record waits before it's sent again as it is.
pub(super) const REFUSED_MS: i64 = 60 * 60 * 1000;

/// The records of a push's answer that it sent: a server could give others back too, which a pull
/// would say more of.
fn asked_for<'a>(
    given: &[ServerRecord],
    sent: impl Iterator<Item = (&'a String, &'a String)>,
) -> Vec<ServerRecord> {
    let sent: BTreeSet<(&String, &String)> = sent.collect_set();
    (given.iter())
        .filter(|r| sent.contains(&(&r.space_id, &r.id)))
        .cloned()
        .collect()
}

/// `isOldDerivedId`: a derived record ID of an earlier generation (UUIDv8 with variant bits 10
/// or 111: `isLegacyDerivedId`, `isOldKeyedId`). Indexed by UTF-16 unit as JS's `id[n]`; an ID
/// too short for a 20th unit counts too, as TS's `'89ab'.includes(id[19] ?? '')` (`''` is in
/// every string).
fn is_old_derived_id(id: &str) -> bool {
    let unit = |n: usize| id.encode_utf16().nth(n);
    unit(14) == Some(u16::from(b'8'))
        && unit(19).is_none_or(|c| "89abef".encode_utf16().any(|v| v == c))
}

/// What `pushTargets` returns: which spaces a push may send dirty records of.
pub(crate) struct PushTargets {
    personal: String,
    listed: IndexMap<String, SpaceRole>,
    fresh: IndexMap<String, bool>,
    /// Spaces neither listed nor new here: for the next pull to say whether they're still there.
    pub unsure: Vec<String>,
}

impl PushTargets {
    /// `writable`
    pub(crate) fn writable(&self, id: &str) -> bool {
        id == self.personal
            || match self.listed.get(id) {
                Some(role) => *role != SpaceRole::Viewer,
                None => self.fresh.get(id) == Some(&true),
            }
    }
}

fn type_of(p: Option<&Obj>) -> Option<&str> {
    p.and_then(|p| p.get("type")).and_then(Value::as_str)
}

/// Whether a text or set in `base` isn't the one last synced. One only written again the same has
/// the last synced version for its base either way.
fn texts_changed(base: &Obj, synced: Option<&Obj>) -> bool {
    let field = |k: &str| synced.and_then(|s| s.get("fields")?.get(k));
    let empty = |v: &Value| match v {
        Value::Null => true,
        Value::String(s) => s.is_empty(),
        Value::Array(a) => a.is_empty(),
        _ => false,
    };
    let fields = base.get("fields").and_then(Value::as_object);
    fields.is_some_and(|f| {
        f.iter()
            .any(|(k, v)| field(k).map_or_else(|| !empty(v), |was| was != v))
    })
}

/// What a push noted of the records it sends ([`SyncEngine::keep_sent`]).
struct Noted {
    /// Its ID (`PushRequest.push_id`).
    push: String,
    /// The records it's noted with.
    ids: BTreeSet<String>,
}

/// `sent` without what `push` sent, `None` if it isn't in there.
fn without(sent: &[Sent], push: &str) -> Option<Vec<Sent>> {
    let at = sent.iter().rposition(|s| s.push == push)?;
    let mut sent = sent.to_vec();
    sent.remove(at);
    Some(sent)
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `push`: sends what changed here: records, purges, deletions and forgets.
    pub(crate) async fn push(&self) -> Result<()> {
        self.history_written().await?;
        let flush = self.st().flush_next;
        self.push_records(flush).await?;
        if flush {
            self.st().flush_next = false;
        }
        self.push_forgets().await
    }

    /// `pushForgets`: deletes records moved off legacy IDs (rekey) on the server, once their
    /// replacements are there (pushed: a seq and nothing unsent), and once the personal space's
    /// tombstones under legacy IDs up to this device's cursor. A record written since the seq
    /// this device saw comes back as a conflict and is moved again (its changes go to the new
    /// record too).
    ///
    /// Divergence: TS returns at once when the transport has no `forget`; here that shows on
    /// the first call (`None`), after the queue was read.
    async fn push_forgets(&self) -> Result<()> {
        let queue: Vec<Forget> = self.queue(meta::FORGETS).await?;
        let to_ids: Vec<String> = queue.iter().filter_map(|f| f.to.clone()).collect();
        let targets: BTreeMap<String, LocalRecord> = self
            .storage
            .get_many(&to_ids)
            .await?
            .into_iter()
            .flatten()
            .map(|r| (r.id.clone(), r))
            .collect_map();
        let mut ready: Vec<Forget> = queue
            .into_iter()
            .filter(|f| match &f.to {
                None => true,
                // Gone here (purged since, or its space): nothing to wait for.
                Some(to) => targets.get(to).is_none_or(|r| r.seq > 0 && !r.dirty),
            })
            .collect();
        let mut tombstones = self
            .storage
            .get_meta(meta::FORGET_TOMBSTONES)
            .await?
            .as_deref()
            == Some("1");
        while !ready.is_empty() || tombstones {
            let take = ready.len().min(MAX_PUSH_RECORDS);
            let batch: Vec<Forget> = ready.drain(..take).collect();
            let cursor = self
                .cursors()
                .await?
                .get(self.personal_space())
                .and_then(Value::as_u64)
                .filter(|c| *c != 0);
            let request = ForgetRequest {
                protocol: None,
                records: batch
                    .iter()
                    .map(|f| ForgetRecord {
                        space_id: f.space_id.clone(),
                        id: f.id.clone(),
                        seq: f.seq,
                    })
                    .collect(),
                tombstones: if tombstones { cursor } else { None },
            };
            let res = match self.transport().forget(&request).await {
                // No forget on this transport.
                None => return Ok(()),
                Some(Ok(res)) => res,
                // A server from before forgetting (a release's app can come out before its
                // server is deployed): the old records stay there and in the queue, for when it
                // can.
                Some(Err(TransportError::Http { status: 404, .. })) => return Ok(()),
                Some(Err(err)) => return Err(err.into()),
            };
            let done: BTreeSet<&str> = res
                .forgotten
                .iter()
                .map(|f| f.id.as_str())
                .chain(res.conflicts.iter().map(|c| c.id.as_str()))
                .collect_set();
            self.update_queue::<Forget>(meta::FORGETS, |q| {
                q.into_iter()
                    .filter(|f| !done.contains(f.id.as_str()))
                    .collect()
            })
            .await?;
            if tombstones {
                self.storage.set_meta(meta::FORGET_TOMBSTONES, "").await?;
                tombstones = false;
            }
            // Written since: back here, moved again with its changes, and forgotten in another
            // round.
            let back = asked_for(&res.conflicts, batch.iter().map(|f| (&f.space_id, &f.id)));
            if !back.is_empty() {
                self.receive(&back).await?;
                self.rekey_received().await?;
                self.st().again = true;
            }
        }
        Ok(())
    }

    /// `pushTargets`: which spaces a push may send dirty records of: the personal space, the
    /// spaces the last pull listed (not those the user may only view), and lists made here that
    /// never reached the server (nothing in them came from it). The server refuses a push with a
    /// record in a space the user can't write as a whole (403), so one stray record would stop
    /// every change from syncing. A space neither listed nor new here holds records from the
    /// server (a list deleted, or one the user was removed from, that a pull broken off before
    /// 0pTdpHbX's fix left behind; or one pushed since the last pull): `unsure`, for the next
    /// pull to say whether it's still there. So is one without the record that a space made here
    /// begins with: what was written into a list just as the pull dropped it.
    pub(crate) async fn push_targets(&self, dirty: &[LocalRecord]) -> Result<PushTargets> {
        let listed: IndexMap<String, SpaceRole> = self
            .spaces()
            .await?
            .into_iter()
            .map(|s| (s.id, s.role))
            .collect();
        let mut fresh: IndexMap<String, bool> = IndexMap::new();
        for r in dirty {
            if r.space_id != self.personal_space()
                && !listed.contains_key(&r.space_id)
                && !fresh.contains_key(&r.space_id)
            {
                let there = self.storage.by_space(&r.space_id).await?;
                let made_here = there.iter().all(|x| x.seq == 0)
                    && there.iter().any(|x| {
                        x.id == x.space_id || type_of(x.payload.as_ref()) == Some("profile")
                    });
                fresh.insert(r.space_id.clone(), made_here);
            }
        }
        let unsure = fresh
            .iter()
            .filter(|(_, is_new)| !**is_new)
            .map(|(id, _)| id.clone())
            .collect();
        Ok(PushTargets {
            personal: self.personal_space().to_owned(),
            listed,
            fresh,
            unsure,
        })
    }

    /// `held`: whether the server left this space's records out in this sync (paused or full):
    /// they wait.
    pub(crate) fn held(&self, space_id: &str) -> bool {
        let st = self.st();
        st.paused_spaces.contains(space_id) || st.full_spaces.contains(space_id)
    }

    /// `pushRecords`: backfills trash marks, sends the queued deletions, the dirty records in
    /// rounds, then the deletions that waited for their copies.
    async fn push_records(&self, flush: bool) -> Result<()> {
        self.trash_catch_up().await?;
        self.backfill_trash_marks().await?;
        // Both only tidy up: where the device refuses it (it's full), it's left for the next sync.
        let _ = self.unmark_viewed().await;
        let _ = self.mark_owed().await;
        self.push_deletions().await?;
        self.push_record_rounds(flush).await?;
        // Moves' purges that waited for their copies, pushed just now.
        self.push_deletions().await
    }

    /// `pushRecordRounds`: rounds of encrypting what's dirty and sending it in batches, until a
    /// round has nothing to send (or `MAX_PUSH_ROUNDS`).
    async fn push_record_rounds(&self, flush: bool) -> Result<()> {
        let hold = self.history_hold_ms();
        // Tasks and habits this push sent as trashed anew: what follows them there is so too, also
        // when it comes back as a conflict and goes out again after them.
        let mut gone_anew: BTreeSet<String> = BTreeSet::new();
        for _ in 0..MAX_PUSH_ROUNDS {
            let mut dirty = self.storage.dirty().await?;
            if self.rekey_dirty(&dirty).await {
                dirty = self.storage.dirty().await?;
            }
            // Read in every round: a record refused in the last one was so after this sync began.
            let now = self.wall();
            self.forget_refused(&dirty, now);
            let targets = self.push_targets(&dirty).await?;
            if !targets.unsure.is_empty() {
                // Known to the pull that follows within this sync: it drops them if they're
                // gone, and lists them (so they go out) if not.
                self.know_spaces(&targets.unsure).await?;
                self.st().again = true;
            }
            let unlooked = self.copies_to_look_at(&dirty).await?;
            if !unlooked.is_empty() {
                self.st().copies_wait = true;
            }
            let mut prepared: Vec<(PushRecord, LocalRecord)> = Vec::new();
            let mut key_ready: BTreeMap<String, bool> = BTreeMap::new();
            let mut newest: BTreeMap<String, Option<String>> = BTreeMap::new();
            // Comments' tasks and habit records' habits, for their trash mark.
            let dirty_by_id: BTreeMap<&str, &LocalRecord> =
                dirty.iter().map(|r| (r.id.as_str(), r)).collect_map();
            for local in &dirty {
                if self.held(&local.space_id) || !targets.writable(&local.space_id) {
                    continue;
                }
                if self.st().refused.contains_key(&local.id) {
                    continue;
                }
                // Deleted for good there, and about to come back under a new ID (`revive`).
                if self.st().to_revive.contains_key(&local.id) {
                    continue;
                }
                // Deleted for good there, or moved: here until the next pull has said which.
                if self.st().pushed_away.iter().any(|(p, _)| p.id == local.id) {
                    continue;
                }
                // Another device's copy of the same task may be here: joined first.
                if unlooked.contains(&local.id) {
                    continue;
                }
                // One rekeyDirty couldn't move: the server would refuse the whole push for it.
                if local.space_id == self.personal_space() && is_old_derived_id(&local.id) {
                    continue;
                }
                let key_id = self.push_key_id(local, &mut newest).await?;
                let ready = match key_ready.get(&key_id) {
                    Some(ready) => *ready,
                    None => {
                        let ready = self.key_on_server(&key_id).await?;
                        key_ready.insert(key_id.clone(), ready);
                        ready
                    }
                };
                if !ready {
                    continue;
                }
                // Activity history waits on the device a while, so it goes as a few records a
                // day.
                let p = local.payload.as_ref();
                if type_of(p) == Some("log") && local.seq == 0 && !flush {
                    if !p.is_some_and(|p| crate::history::chunk_ripe(p, now, hold)) {
                        continue;
                    }
                    let mut st = self.st();
                    if st.open_chunks.get(&local.space_id) == Some(&local.id) {
                        st.open_chunks.remove(&local.space_id);
                    }
                }
                let parent = match trash_parent_id(p) {
                    Some(of) => match dirty_by_id.get(of) {
                        Some(r) => Some((*r).clone()),
                        None => self.storage.get(of).await?,
                    },
                    None => None,
                };
                let trashed = trash_mark(local, parent.as_ref());
                let anew = trashed_anew(local, parent.as_ref())
                    || (trashed
                        && parent
                            .as_ref()
                            .is_some_and(|parent| gone_anew.contains(&parent.id)));
                if let Some(mut record) = self.encrypt_for_push(local, &key_id, trashed).await? {
                    record.trashed_anew = anew.then_some(true);
                    if anew && in_trash(&local.id, &local.space_id, local.payload.as_ref()) {
                        gone_anew.insert(local.id.clone());
                    }
                    prepared.push((record, local.clone()));
                }
            }
            // Those marked anew for their task's or habit's sake go before it: should this break
            // off, it's still dirty and they get the mark next time too.
            let rest = |(record, local): &(PushRecord, LocalRecord)| {
                record.trashed_anew != Some(true)
                    || in_trash(&local.id, &local.space_id, local.payload.as_ref())
            };
            sort_shared(&mut prepared, |a, b| rest(a).cmp(&rest(b)));
            // Only records whose list key is unknown yet are left: nothing to do until a pull
            // brings it.
            if prepared.is_empty() {
                return Ok(());
            }
            // Split by count and by size, so no request exceeds the server's limits.
            let mut batch: Vec<(PushRecord, LocalRecord)> = Vec::new();
            let mut bytes = 0usize;
            for item in prepared {
                let size = item.0.ciphertext.len();
                if !batch.is_empty()
                    && (batch.len() >= MAX_PUSH_RECORDS || bytes + size > MAX_PUSH_BYTES)
                {
                    self.push_or_split(&batch).await?;
                    batch.clear();
                    bytes = 0;
                }
                batch.push(item);
                bytes += size;
            }
            if !batch.is_empty() {
                self.push_or_split(&batch).await?;
            }
        }
        Ok(())
    }

    /// `pushKeyId`: the key a record goes out under: the newest version of its list's key this
    /// device has, once that one is on the server, where the record was written or pulled under
    /// an older one (a device that wrote offline before a rotation, or merged an older version
    /// from the server and pushes the result), so nothing goes back under a key a former member
    /// holds (YVQr8X52). Never an older version than its own; the personal space's records keep
    /// the master key.
    async fn push_key_id(
        &self,
        r: &LocalRecord,
        newest: &mut BTreeMap<String, Option<String>>,
    ) -> Result<String> {
        if r.space_id == self.personal_space() {
            return Ok(r.key_id.clone());
        }
        if !newest.contains_key(&r.space_id) {
            let key_id = self.current_key_id(&r.space_id).await?;
            let on_server = match &key_id {
                Some(key_id) if !key_id.is_empty() => self.key_on_server(key_id).await?,
                _ => false,
            };
            newest.insert(r.space_id.clone(), key_id.filter(|_| on_server));
        }
        // `!keyId`: none, or an empty one.
        let Some(key_id) = newest
            .get(&r.space_id)
            .cloned()
            .flatten()
            .filter(|k| !k.is_empty())
        else {
            return Ok(r.key_id.clone());
        };
        // The newest one is parsed only when the record's own is of this space, as TS's `&&`
        // (where `parseKeyId(keyId)!.version` throws a TypeError on an ID that isn't one).
        if let Some((space, version)) = parse_key_id(&r.key_id)
            && space == r.space_id
        {
            let newest_version = parse_key_id(&key_id)
                .map(|(_, version)| version)
                .ok_or_else(|| EngineError::Other("Invalid key ID".into()))?;
            if version >= newest_version {
                return Ok(r.key_id.clone());
            }
        }
        Ok(key_id)
    }

    /// `encryptForPush`: the record as the server takes it; `None` for records that can't be
    /// pushed (yet).
    async fn encrypt_for_push(
        &self,
        r: &LocalRecord,
        key_id: &str,
        trashed: bool,
    ) -> Result<Option<PushRecord>> {
        let Some(key) = self.key_for(key_id).await? else {
            return Ok(None); // list key not known yet; retried later
        };
        // What readers refuse (record_crypto.rs): a merge can be larger than each side was.
        let size = r.payload.as_ref().map_or(0, |p| stringify_fields(p).len());
        if size > MAX_PAYLOAD_BYTES {
            self.shell
                .warn(&format!("record {} is too large to push", r.id));
            return Ok(None);
        }
        let payload = r.payload.clone().map_or(Value::Null, Value::Object);
        let address = RecordAddress {
            space_id: &r.space_id,
            id: &r.id,
            key_id,
        };
        let ciphertext = encrypt_json(
            &mut ShellRandom(&self.shell),
            &address,
            key.as_slice(),
            &payload,
        )
        .map_err(|e| EngineError::Other(e.to_string()))?;
        if ciphertext.len() > MAX_CIPHERTEXT_BYTES {
            // Can't happen for records written through write(); skip it so it can't block the
            // rest.
            self.shell
                .warn(&format!("record {} is too large to push", r.id));
            return Ok(None);
        }
        Ok(Some(PushRecord {
            space_id: r.space_id.clone(),
            id: r.id.clone(),
            key_id: key_id.to_owned(),
            ciphertext,
            base_seq: r.seq,
            // Keys are never overwritten on the server (docs/decisions.md).
            create_only: (type_of(r.payload.as_ref()) == Some("key")).then_some(true),
            trashed: trashed.then_some(true),
            trashed_anew: None,
        }))
    }

    /// Forgets the refused records that are to be sent again (edited since, or refused more than
    /// `REFUSED_MS` ago) and those that are gone, so they don't count towards `MAX_REFUSED`.
    fn forget_refused(&self, dirty: &[LocalRecord], now: i64) {
        let mut st = self.st();
        if st.refused.is_empty() {
            return;
        }
        let revs: BTreeMap<&str, u64> = dirty.iter().map(|r| (r.id.as_str(), r.rev)).collect_map();
        st.refused.retain(|id, (rev, at)| {
            revs.get(id.as_str()) == Some(rev) && (0..REFUSED_MS).contains(&now.saturating_sub(*at))
        });
    }

    /// Pushes a batch; where the server refuses it as malformed (400), its halves, down to the
    /// records it refuses, which are set aside (`State::refused`): one of them would stop every
    /// change on this device from syncing, and the pull after it (z5Xz05bv). Past
    /// `MAX_REFUSED` of them it isn't about single records: the refusal fails the sync.
    async fn push_or_split(&self, batch: &[(PushRecord, LocalRecord)]) -> Result<()> {
        let mut parts = vec![batch];
        while let Some(part) = parts.pop() {
            let err = match self.push_batch(part).await {
                Err(EngineError::Transport(err @ TransportError::Http { status: 400, .. })) => err,
                Err(err) => return Err(err),
                Ok(()) => continue,
            };
            if let [(_, local)] = part {
                {
                    let mut st = self.st();
                    if st.refused.len() >= MAX_REFUSED {
                        return Err(err.into());
                    }
                    st.refused
                        .insert(local.id.clone(), (local.rev, self.wall()));
                }
                self.shell
                    .warn(&format!("the server refused record {}: {err}", local.id));
            } else {
                let (first, second) = part.split_at(part.len() / 2);
                parts.push(second);
                parts.push(first);
            }
        }
        Ok(())
    }

    /// Keeps what a push without an answer sent (`State::unanswered`), as merge bases.
    fn keep_unanswered(&self, batch: &[(PushRecord, LocalRecord)]) -> Result<()> {
        for (_, local) in batch {
            let Some(payload) = local
                .payload
                .as_ref()
                .filter(|p| type_of(Some(p)) != Some("key"))
            else {
                continue;
            };
            let base = merge_base(payload)?;
            let mut st = self.st();
            let sent = st.unanswered.entry(local.id.clone()).or_default();
            if !sent.contains(&base) {
                if sent.len() >= MAX_UNANSWERED {
                    sent.remove(0);
                }
                sent.push(base);
            }
        }
        Ok(())
    }

    /// Keeps the texts and sets about to go out with their records (`LocalRecord::sent`), for a
    /// push whose answer never comes. Returns the push's ID and which records it's noted with, where
    /// there are any. A store that can't take it doesn't stop the push: what's written here has to
    /// get off a device that's full.
    async fn keep_sent(&self, batch: &[(PushRecord, LocalRecord)]) -> Result<Option<Noted>> {
        let mut going: BTreeMap<&str, (u64, Obj)> = BTreeMap::new();
        for (record, local) in batch {
            let Some(payload) = &local.payload else {
                continue;
            };
            if matches!(type_of(Some(payload)), Some("key" | "log")) {
                continue;
            }
            let base = merge_base(payload)?;
            // One new to the server without any text or set yet, too: what's first written here
            // and elsewhere since is all kept only against a version without it.
            let new = local.synced.is_none()
                && type_of(Some(payload)).is_some_and(|t| {
                    let mut merged = [Strategy::Text, Strategy::Set]
                        .into_iter()
                        .flat_map(|s| fields_merged_by(t, s));
                    merged.next().is_some()
                });
            if new || texts_changed(&base, local.synced.as_ref()) {
                going.insert(&local.id, (record.base_seq, base));
            }
        }
        if going.is_empty() {
            return Ok(None);
        }
        let push = crate::ids::new_id(&mut ShellRandom(&self.shell));
        let ids: Vec<String> = going.keys().map(|id| (*id).to_owned()).collect();
        let mut added: BTreeSet<String> = BTreeSet::new();
        let stored = self
            .storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, id: &str| {
                // Called again when the transaction is: the last call counts.
                added.remove(id);
                let (Some(cur), Some((base_seq, base))) = (cur, going.get(id)) else {
                    return Ok(None);
                };
                // Another tab merged a newer version meanwhile: this isn't what that's built on.
                let size = |s: &Obj| stringify_fields(s).len();
                if cur.seq != *base_seq || size(base) > MAX_SENT_BYTES {
                    return Ok(None);
                }
                let mut sent = cur.sent.clone();
                sent.push(Sent {
                    push: push.clone(),
                    version: base.clone(),
                });
                let mut total: usize = sent.iter().map(|s| size(&s.version)).sum();
                let first = usize::from(sent.first().is_some_and(Sent::is_elsewhere));
                while sent.len() > MAX_SENT + first || total > MAX_SENT_BYTES {
                    total -= size(&sent.remove(first).version);
                }
                added.insert(id.to_owned());
                Ok(Some(LocalRecord { sent, ..cur }))
            })
            .await;
        if stored.is_err() {
            self.shell
                .warn("couldn't note what this push sends, sending it all the same");
            return Ok(None);
        }
        Ok((!added.is_empty()).then_some(Noted { push, ids: added }))
    }

    /// The pushes noted with records that still wait here (`LocalRecord::sent`), newest first: the
    /// next pull asks which of them arrived. Read from the store, so those of the app's last run
    /// and of another tab are among them.
    pub(super) async fn unheard_pushes(&self) -> Result<Vec<String>> {
        let dirty = self.storage.dirty().await?;
        // Those of records a move here copied since, too: they're gone, and the server's version
        // of them is still to be merged into the copy.
        let moved = self.queue::<MoveBase>(meta::MOVE_BASES).await?;
        let noted: Vec<&[Sent]> = (dirty.iter().map(|r| r.sent.as_slice()))
            .chain(moved.iter().map(|b| b.sent.as_slice()))
            .collect();
        // Each record's last one first, then the ones before: the server knows only a session's
        // last push into a space, so of more than a pull may ask about (a server that keeps
        // failing) the older ones are left out, and their texts are merged as before.
        let most = noted.iter().map(|s| s.len()).max().unwrap_or(0);
        let mut pushes: IndexSet<&str> = IndexSet::new();
        for back in 0..most {
            pushes.extend(
                noted
                    .iter()
                    .filter_map(|s| s.iter().nth_back(back))
                    .filter(|s| !s.is_elsewhere())
                    .map(|s| s.push.as_str()),
            );
        }
        Ok(pushes
            .into_iter()
            .take(MAX_PULL_PUSHED)
            .map(str::to_owned)
            .collect())
    }

    /// Takes in that the server took a push whose answer never came (`PullResponse.pushed`),
    /// before the pull's records are merged: what it sent is the version the text here was
    /// written on, and any newer version of the server's was too. Without it, one that another
    /// device wrote on top of that push is merged against the version before it, and what the push
    /// brought is there twice (Zyx6h8Tk). `seq` and `dirty` stay: the page brings the rest.
    pub(super) async fn take_pushed(&self, pushed: &Pushed, page: &[ServerRecord]) -> Result<()> {
        let older = |a: &Accepted| page.iter().any(|r| r.id == a.id && r.seq < a.seq);
        let took: BTreeMap<&str, &Accepted> = (pushed.accepted.iter())
            // Written while the page was read: what's in there isn't built on it.
            .filter(|a| !older(a))
            .map(|a| (a.id.as_str(), a))
            .collect_map();
        let ids: Vec<String> = took.keys().map(|id| (*id).to_owned()).collect();
        self.storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, id: &str| {
                Ok(cur.and_then(|cur| {
                    let a = took.get(id)?;
                    if cur.space_id != a.space_id || cur.seq >= a.seq {
                        return None;
                    }
                    let at = cur.sent.iter().rposition(|s| s.push == pushed.push_id)?;
                    let (hit, later) = cur.sent.get(at..)?.split_first()?;
                    Some(LocalRecord {
                        synced: Some(hit.version.clone()),
                        // Those before it are older than what the server has. Also what tells a
                        // write that began before this that the record moved (`PutRow::base_sent`).
                        sent: later.to_vec(),
                        ..cur
                    })
                }))
            })
            .await?;
        // One a move here copied: the same for what comes back to the copy (`keep_for_moved`).
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |mut list| {
            for b in &mut list {
                let hit = (took.get(b.id.as_str()))
                    .filter(|a| b.space_id == a.space_id && b.seq < a.seq)
                    .and_then(|_| b.sent.iter().rposition(|s| s.push == pushed.push_id));
                if let Some(at) = hit {
                    let later = b.sent.split_off(at.saturating_add(1));
                    b.synced = b.sent.pop().map(|s| s.version);
                    b.sent = later;
                }
            }
            list
        })
        .await
    }

    /// Takes out what a push the server refused had added ([`Self::keep_sent`]): it never had it.
    /// Where that fails they stay, which does no harm: no version of the server's is one of them.
    async fn forget_sent(&self, noted: &Noted) {
        let ids: Vec<String> = noted.ids.iter().cloned().collect();
        let _ = self
            .storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, _: &str| {
                Ok(cur.and_then(|cur| {
                    let sent = without(&cur.sent, &noted.push)?;
                    Some(LocalRecord { sent, ..cur })
                }))
            })
            .await;
    }

    /// The version a push without an answer sent that the server has now, if it does: what the
    /// one here (or the one a move copied, with what's `stored` of it) was written on, so it's the merge base. Against the older one a line typed
    /// on since would be there twice, half and whole. The very same write, so its times too: the
    /// same text written by somebody else, where the push never arrived, is theirs to keep.
    pub(crate) fn sent_base(
        &self,
        id: &str,
        stored: &[Sent],
        payload: &Obj,
    ) -> Result<Option<Obj>> {
        let st = self.st();
        let sent = st.unanswered.get(id).map_or(&[][..], Vec::as_slice);
        if sent.is_empty() && stored.is_empty() {
            return Ok(None);
        }
        let now = merge_base(payload)?;
        let fields = now.get("fields").and_then(Value::as_object);
        let same_write = |s: &&Obj| {
            s.get("type") == now.get("type")
                && filled(s).get("fields") == now.get("fields")
                && fields.is_none_or(|f| f.keys().all(|k| time_of(s, k) == time_of(&now, k)))
        };
        Ok(sent
            .iter()
            .chain(stored.iter().map(|s| &s.version))
            .find(same_write)
            .cloned())
    }

    /// What the only push without an answer sent of a record the server turned out to have, where
    /// this device knows no synced version: what's here and the version elsewhere were both written
    /// on it. With several nobody can say which got there: none then, and the draft shows more
    /// rather than less. (`LocalRecord::sent` isn't asked: what's there may never have gone out.)
    pub(crate) fn last_sent(&self, id: &str) -> Option<Obj> {
        match self.st().unanswered.get(id)?.as_slice() {
            [only] => Some(only.clone()),
            _ => None,
        }
    }

    /// `pushBatch`: sends one request and takes the server's answer in: seqs, conflicts, spaces
    /// paused, full or deleted.
    async fn push_batch(&self, batch: &[(PushRecord, LocalRecord)]) -> Result<()> {
        if batch.is_empty() {
            return Ok(());
        }
        let noted = self.keep_sent(batch).await?;
        let request = PushRequest {
            protocol: None,
            records: batch.iter().map(|(record, _)| record.clone()).collect(),
            purges: Vec::new(),
            delete_spaces: Vec::new(),
            push_id: noted.as_ref().map(|n| n.push.clone()),
        };
        let mut res = match self.transport().push(&request).await {
            Ok(res) => res,
            Err(err) => {
                // 408: something on the way gave up waiting, the server may have taken it.
                let refused = matches!(
                    err,
                    TransportError::Http {
                        status: 400..=407 | 409..=499,
                        ..
                    }
                );
                if refused {
                    if let Some(noted) = &noted {
                        self.forget_sent(noted).await;
                    }
                } else {
                    self.keep_unanswered(batch)?;
                }
                return Err(err.into());
            }
        };
        {
            let mut st = self.st();
            for id in res.paused.iter().flatten() {
                st.paused_spaces.insert(id.clone());
            }
            for id in res.full.iter().flatten() {
                st.full_spaces.insert(id.clone());
            }
        }
        let sent: BTreeMap<&str, &(PushRecord, LocalRecord)> =
            batch.iter().map(|b| (b.0.id.as_str(), b)).collect_map();
        let seqs: IndexMap<String, u64> =
            res.accepted.iter().map(|a| (a.id.clone(), a.seq)).collect();
        // The merge bases, worked out before the transaction (`mergeBase` inside it in TS).
        let mut bases: BTreeMap<&str, Option<Obj>> = BTreeMap::new();
        for id in seqs.keys() {
            if let Some((_, pushed)) = sent.get(id.as_str()) {
                let base = match &pushed.payload {
                    Some(p) => Some(merge_base(p)?),
                    None => None,
                };
                bases.insert(id, base);
            }
        }
        // Also those it didn't take (paused, full): what this push noted goes. Of a conflict it
        // stays until that's merged, which takes it out: the version in there may be this push's own
        // (it arrived twice), and a stop before it's stored would leave nothing to know it by.
        let conflicts: BTreeSet<&String> = res.conflicts.iter().map(|r| &r.id).collect_set();
        let left = (noted.iter())
            .flat_map(|n| &n.ids)
            .filter(|id| !seqs.contains_key(*id) && !conflicts.contains(*id));
        let ids: Vec<String> = seqs.keys().chain(left).cloned().collect();
        self.storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, id: &str| {
                if !seqs.contains_key(id) {
                    return Ok(cur.and_then(|cur| {
                        let sent = without(&cur.sent, &noted.as_ref()?.push)?;
                        Some(LocalRecord { sent, ..cur })
                    }));
                }
                let (Some((record, pushed)), Some(cur), Some(seq)) =
                    (sent.get(id), cur, seqs.get(id).copied())
                else {
                    return Ok(None);
                };
                let unchanged = cur.rev == pushed.rev;
                Ok(Some(LocalRecord {
                    // The key it went out under (pushKeyId), which the server's copy has now
                    key_id: record.key_id.clone(),
                    seq,
                    synced: bases.get(id).cloned().flatten(),
                    dirty: if unchanged { false } else { cur.dirty },
                    sent: Vec::new(),
                    ..cur
                }))
            })
            .await?;
        {
            let mut st = self.st();
            for id in seqs.keys() {
                st.unanswered.remove(id);
            }
        }
        let accepted: Vec<LocalRecord> = batch
            .iter()
            .filter(|(record, _)| seqs.contains_key(&record.id))
            .map(|(_, local)| local.clone())
            .collect();
        self.base_moved_on(&seqs, &accepted).await?;
        self.check_files_of(&accepted).await?;
        let spaces: Vec<String> = res.accepted.iter().map(|a| a.space_id.clone()).collect();
        self.know_spaces(&spaces).await?;
        let sent = batch.iter().map(|(r, _)| (&r.space_id, &r.id));
        self.receive(&asked_for(&res.conflicts, sent)).await?;
        self.keep_until_pulled(&mut res).await?;
        self.drop_deleted(&res, &[]).await
    }

    /// `baseMovedOn`: a move here copied some of the records a push just stored, while that push
    /// was on its way (`MoveBase.seq` 0, a purge without `base_seq`): the version stored is the
    /// one it copied, so the purge goes only of that one from now on. Newer versions other
    /// devices write come back to the copy (keepForMoved), rather than going with an
    /// unconditional purge.
    ///
    /// Unless it was changed here after the copy: the app's end cut the purge off before the
    /// record was gone here, and it was there to be edited. The purge is of an older version then,
    /// so what was changed comes back to the copy too (AfgZ1ESQ).
    async fn base_moved_on(
        &self,
        seqs: &IndexMap<String, u64>,
        stored: &[LocalRecord],
    ) -> Result<()> {
        let early: Vec<MoveBase> = self
            .queue::<MoveBase>(meta::MOVE_BASES)
            .await?
            .into_iter()
            .filter(|b| b.seq == 0 && seqs.contains_key(&b.id))
            .collect();
        if early.is_empty() {
            return Ok(());
        }
        let mut of: BTreeMap<String, u64> = BTreeMap::new();
        for b in &early {
            let Some(&seq) = seqs.get(&b.id) else {
                continue;
            };
            let pushed = stored.iter().find(|r| r.id == b.id);
            let changed = match pushed.and_then(|r| r.payload.as_ref()) {
                Some(p) => changed_since(p, &b.payload, b.synced.as_ref())?,
                None => None,
            };
            of.insert(
                b.id.clone(),
                if changed.is_some() {
                    older_than(seq)
                } else {
                    seq
                },
            );
        }
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
            list.into_iter()
                .map(|b| match of.get(&b.id) {
                    Some(&seq) if b.seq == 0 => MoveBase { seq, ..b },
                    _ => b,
                })
                .collect()
        })
        .await?;
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            queue
                .into_iter()
                .map(|mut p| {
                    if p.purge.base_seq.is_none() {
                        p.purge.base_seq = of.get(&p.purge.id).copied();
                    }
                    p
                })
                .collect()
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::is_old_derived_id;

    #[test]
    fn old_derived_ids_as_ts() {
        assert!(is_old_derived_id("00000000-0000-8000-8000-000000000000"));
        assert!(is_old_derived_id("00000000-0000-8000-f000-000000000000"));
        assert!(!is_old_derived_id("00000000-0000-8000-c000-000000000000"));
        assert!(!is_old_derived_id("00000000-0000-4000-8000-000000000000"));
        // No 20th character: `'89ab'.includes(undefined ?? '')` is true in TS.
        assert!(is_old_derived_id("00000000-0000-8"));
        assert!(!is_old_derived_id("00000000-0000-"));
    }
}
