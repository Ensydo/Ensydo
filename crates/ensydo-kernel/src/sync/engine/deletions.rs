//! Port of part of the TS core's `sync/engine.ts`: purges (deleting for good), deleting
//! lists, the drafts kept from purges ([`Rescued`]), the deletion logs, and sending the
//! deletions to the server.

use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::{
    MAX_PUSH_RECORDS, MAX_PUSH_SPACE_DELETES, Purge, PurgedRecord, PushRequest, PushResponse,
};
use indexmap::{IndexMap, IndexSet};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::push::{MAX_REFUSED, REFUSED_MS};
use super::{
    DELETION_LOG_MS, EngineError, MAX_PUSH_ROUNDS, MoveBase, QueuedPurge, RESCUED_TYPES, Rescued,
    Result, SyncEngine, js_number, meta,
};
use crate::ids::new_id;
use crate::js::cmp_utf16;
use crate::keys::record_ids;
use crate::merge::{
    Obj, Strategy, fields_merged_by, merge_base, merge_payloads, payloads_equal, time_of,
};
use crate::moved::{CarriedText, changed_since, former_ids_in, rescued_ids};
use crate::repo::trash::only_taken_back;
use crate::repo::{fields_of, str_field, type_of};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::{Transport, TransportError};
use crate::sync::trash_mark::has_own_trash;

/// A deletion log entry: what `T` says and when this device logged it (`T & { at: number }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Logged<T> {
    /// The entry.
    #[serde(flatten)]
    pub entry: T,
    /// When it was logged (this device's clock, ms), written as JS writes a number (`1`, not
    /// `1.0`).
    #[serde(serialize_with = "js_number")]
    pub at: f64,
}

/// A space deletion log entry (`{ id }`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct SpaceId {
    /// The deleted space.
    pub id: String,
}

/// A time in ms as JS keeps it, a number.
fn ms(wall: i64) -> f64 {
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since the epoch stay far below 2^53, as in JS"
    )]
    let t = wall as f64;
    t
}

/// `RESCUED_TYPES.has(payload.type)`, and a routine's check-ins: kept for the routine a move made
/// of it (`rejoin_moved`), never a draft.
fn rescued_type(payload: &Obj) -> bool {
    payload
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|t| RESCUED_TYPES.contains(&t) || t == "habitLog")
}

/// The base for a purge of a version that isn't the server's, `seq`, but an older one: the server
/// leaves the record and hands its version back. Not for `seq` 1, the first record a space ever
/// got: nothing is older, and the purge goes through.
pub(super) fn older_than(seq: u64) -> u64 {
    seq.saturating_sub(1).max(1)
}

/// A queued purge as it goes to the server. A move's of a copy this device never sent names a
/// version the server can't have: another device may have sent one under the same ID since the last
/// pull (both moved the task there), and that comes back to the copy, like any newer one.
fn as_sent(p: &QueuedPurge) -> Purge {
    let unsent = p.purge.base_seq.is_none() && p.copies.is_some();
    Purge {
        base_seq: p.purge.base_seq.or(unsent.then(|| older_than(0))),
        ..p.purge.clone()
    }
}

/// Whether a kept record holds changes made here: no partial, no comment's unchanged task.
fn changed_here(k: &Rescued) -> bool {
    k.partial != Some(true)
        && k.context != Some(true)
        && !k
            .synced
            .as_ref()
            .is_some_and(|was| as_base(&k.payload, was))
}

/// Whether what's kept of a record now takes the place of what was kept of it before. What was
/// changed here after a move copied it (`local`) stands beside the rest, and so do others' changes
/// (`partial`, only what changed) and the whole task (one changed here, or a comment's, `context`):
/// neither has what's in the other, and both go to the copy.
fn replaces(now: &Rescued, was: &Rescued) -> bool {
    let is = |set: Option<bool>| set == Some(true);
    now.id == was.id && is(now.local) == is(was.local) && is(now.partial) == is(was.partial)
}

/// Whether `now` has all that was changed here in `was` (a record, or one of its entries) after
/// `since`, the newest time in the version both started from (`base`): each value and entry as it
/// is, of a text each line that `base` doesn't have. In doubt it hasn't, and nothing where only
/// `now` is deleted: it's out of sight there. Only the place in the list doesn't count.
fn has_changes(now: &Obj, was: &Obj, base: Option<&Obj>, since: &str) -> bool {
    let deleted = |p| fields_of(p).get("deletedAt").is_some_and(|t| !t.is_null());
    let hidden = deleted(now) && !deleted(was);
    for (name, value) in fields_of(was) {
        let there = fields_of(now).get(name).filter(|_| !hidden);
        if name == "order" || there == Some(value) {
            continue;
        }
        if fields_merged_by(type_of(was), Strategy::Entries).any(|n| n == name) {
            for (id, was) in value.as_object().into_iter().flatten() {
                let now = there.and_then(|t| t.get(id));
                if now != Some(was)
                    && !matches!((now, was), (Some(Value::Object(now)), Value::Object(was))
                        if has_changes(now, was, None, since))
                {
                    return false;
                }
            }
            continue;
        }
        let old = base.and_then(|b| fields_of(b).get(name));
        if old == Some(value) || cmp_utf16(&time_of(was, name), since).is_le() {
            continue;
        }
        let Some(text) = value.as_str() else {
            return false;
        };
        let times = |text: Option<&Value>, line| {
            let text = text.and_then(Value::as_str).unwrap_or_default();
            text.split('\n').filter(|l| *l == line).count()
        };
        for line in text.split('\n').filter(|l| !l.is_empty()) {
            if times(Some(value), line) > times(there, line).max(times(old, line)) {
                return false;
            }
        }
    }
    true
}

/// Brings what was kept of a record before (`was`) into what's kept of it now, if that was changed
/// from the same synced version: the list went away twice, and it was written on in between.
/// Nothing to do where it has all of that; else both are merged, as two devices' changes are.
/// Whether it did: not where one of them would lose something (or the record, one being in the
/// trash): then both stay.
fn with_before(now: &mut Rescued, was: &Rescued) -> bool {
    if now.partial.is_some() || now.synced != was.synced || now.restored != was.restored {
        return false;
    }
    let base = now.synced.as_ref();
    let since = base.and_then(|b| b.get("t")).and_then(Value::as_str);
    let has = |p: &Obj, k: &Obj| has_changes(p, k, base, since.unwrap_or_default());
    if has(&now.payload, &was.payload) {
        return true;
    }
    match merge_payloads(&now.payload, &was.payload, base) {
        Ok(both) if has(&both, &now.payload) && has(&both, &was.payload) => {
            now.payload = both;
            now.context = None;
            true
        }
        _ => false,
    }
}

/// Whether a record is as its base has it: nothing in it was changed here.
pub(super) fn as_base(payload: &Obj, was: &Obj) -> bool {
    // Not by the time a base keeps, which one from before that lacks.
    let now = merge_base(payload).ok();
    let but_ts = |(k, _): &(&String, &Value)| k.as_str() != "ts";
    now.is_some_and(|now| now.iter().filter(but_ts).eq(was.iter().filter(but_ts)))
}

impl QueuedPurge {
    /// The list whose deletion this waits for, of those still queued.
    fn waits_for(&self, deleting: &[String]) -> Option<&str> {
        self.gone_with
            .as_deref()
            .filter(|list| deleting.iter().any(|id| id == list))
    }
}

/// A stored queue as `f` changes it; none where that changes nothing. (Apart from
/// [`SyncEngine::update_queue`], so it's compiled once for each kind of queue, not for each `f`.)
fn changed_queue<Q: Serialize + DeserializeOwned>(
    saved: Option<&str>,
    f: &mut dyn FnMut(Vec<Q>) -> Vec<Q>,
) -> Result<Option<String>> {
    let list = match saved {
        Some(s) if !s.is_empty() => serde_json::from_str(s)?,
        _ => Vec::new(),
    };
    let next = serde_json::to_string(&f(list))?;
    Ok((next != saved.unwrap_or("[]")).then_some(next))
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `purge`: deletes records for good, here now, elsewhere with the next sync. Wins over
    /// concurrent edits, unless they're a move's (`copied`: the records as the move copied them):
    /// then what other devices sync to them before the purge reaches the server goes to their
    /// copies (receive, `push_deletions`, repo/moved.ts). Such a purge goes out only once the
    /// records the move made (`copies`) are on the server: before that, another device would
    /// find the task gone with no copy to bring its changes to (q5Nd8RtS).
    ///
    /// # Errors
    /// When storage fails or holds something else.
    pub async fn purge(
        &self,
        ids: &[String],
        copied: &[LocalRecord],
        copies: &[String],
    ) -> Result<()> {
        self.purge_as(ids, copied, copies, None).await?;
        // Not after a move: its copy names what the task did, and joining it to another device's
        // (`moved/join.rs`) comes right after.
        if copies.is_empty() {
            // They're deleted: where this fails, the next sync does it.
            let _ = self.drop_carried_texts().await;
        }
        Ok(())
    }

    /// Deletes the finished `copy` of a tick undone at `at`, here now, elsewhere with the next
    /// sync. Unless another device ticked the same date after that: its copy has the same ID, and
    /// the task is on its next date by that tick, so the copy stays (DKxzZ0jS).
    pub(crate) async fn purge_undone(&self, copy: &str, at: &str) -> Result<()> {
        self.purge_as(&[copy.to_owned()], &[], &[], Some(at)).await
    }

    /// Deletes these on the server right away, each only in the version known here, then here:
    /// nothing is queued. Whether that's settled: not where another device just wrote in one,
    /// which the next pull brings.
    pub(crate) async fn purge_now(&self, records: &[&LocalRecord]) -> Result<bool> {
        for some in records.chunks(MAX_PUSH_RECORDS) {
            let purges: Vec<Purge> = some
                .iter()
                .map(|r| Purge {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                    // Never known to be there: the server refuses a purge of version 0.
                    base_seq: Some(if r.seq == 0 { older_than(0) } else { r.seq }),
                })
                .collect();
            let sent = self
                .transport()
                .push(&PushRequest {
                    push_id: None,
                    protocol: None,
                    records: Vec::new(),
                    purges,
                    delete_spaces: Vec::new(),
                })
                .await;
            let mut res = match sent {
                Ok(res) => res,
                // Asked again, it would stop every sync.
                Err(err @ TransportError::Http { status: 400, .. }) => {
                    self.shell
                        .warn(&format!("the server refused a purge: {err}"));
                    return Ok(true);
                }
                Err(err) => return Err(err.into()),
            };
            let refused = res.refused.clone().unwrap_or_default();
            let mut settled = true;
            for r in some {
                if res.conflicts.iter().any(|c| c.id == r.id) || refused.contains(&r.space_id) {
                    settled = false;
                } else if !res.purged.iter().any(|p| p.id == r.id) {
                    // It names none it doesn't have: never pushed, or gone already.
                    res.purged.push(PurgedRecord {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: r.seq,
                    });
                }
            }
            self.drop_deleted(&res, &[]).await?;
            if !settled {
                return Ok(false);
            }
        }
        Ok(true)
    }

    async fn purge_as(
        &self,
        ids: &[String],
        copied: &[LocalRecord],
        copies: &[String],
        undone: Option<&str>,
    ) -> Result<()> {
        // A move's history looks up the record it was moved from.
        self.history_written().await?;
        // Deleted by the user now: not to come back.
        let back = ids.iter().cloned().collect_set();
        self.forget_restored(&back).await?;
        self.unmark_reviving(&back).await?;
        let records: Vec<LocalRecord> = self
            .storage
            .get_many(ids)
            .await?
            .into_iter()
            .flatten()
            .collect();
        // Only what is here: another device may still make a record under an ID this one never
        // had (a move's copy whose write failed), and that one is to come in.
        self.st()
            .purged_here
            .extend(records.iter().map(|r| (r.id.clone(), r.space_id.clone())));
        self.st().none_freed = false;
        // As copied, not as now: a sync may have merged in more since, which the copy doesn't have.
        let going: BTreeSet<&String> = ids.iter().collect_set();
        let moved: IndexMap<String, &LocalRecord> = copied
            .iter()
            .filter(|r| going.contains(&r.id))
            .map(|r| (r.id.clone(), r))
            .collect();
        // Copied before its first push landed, which landed since: of the version that push sent,
        // as baseMovedOn makes it when the push lands after this. Without a base the purge would
        // throw away whatever other devices synced to it meanwhile (XI7eXG6V).
        let mut base_seq: IndexMap<String, u64> = IndexMap::new();
        for r in moved.values() {
            let now = records.iter().find(|x| x.id == r.id);
            let seq = if r.seq != 0 {
                r.seq
            } else {
                now.filter(|n| n.space_id == r.space_id).map_or(0, |n| {
                    // A version there that can't be read here yet (the answer to the push was
                    // lost, and others wrote under a newer key): of an older one than that, so
                    // that it comes back to the copy (AfgZ1ESQ).
                    let unread = n.pending.as_ref().map_or(0, |p| older_than(p.seq));
                    // Changed since, and that's there already: the same, or a stop before it's
                    // kept below (a full device, a kill) would lose it with this purge.
                    let same = match (&n.payload, &r.payload) {
                        (Some(now), Some(was)) => payloads_equal(now, was),
                        (now, was) => now.is_some() == was.is_some(),
                    };
                    match n.seq {
                        0 => unread,
                        seq if same => seq,
                        seq => older_than(seq),
                    }
                })
            };
            base_seq.insert(r.id.clone(), seq);
        }
        if !moved.is_empty() {
            let bases: Vec<MoveBase> = moved
                .values()
                .filter(|r| r.payload.as_ref().is_some_and(rescued_type))
                .filter_map(|r| {
                    Some(MoveBase {
                        id: r.id.clone(),
                        space_id: r.space_id.clone(),
                        seq: *base_seq.get(&r.id)?,
                        payload: r.payload.clone()?,
                        synced: r.synced.clone(),
                        sent: r.sent.clone(),
                        seen: None,
                    })
                })
                .collect();
            let base_ids: BTreeSet<&str> = bases.iter().map(|b| b.id.as_str()).collect_set();
            if !bases.is_empty() {
                self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
                    let mut next: Vec<MoveBase> = list
                        .into_iter()
                        .filter(|b| !base_ids.contains(b.id.as_str()))
                        .collect();
                    next.extend(bases.iter().cloned());
                    next
                })
                .await?;
            }
        }
        // Tasks that are gone already, or about to be: moved twice here at once (by the user while a
        // sync had them follow their parent, or in two tabs), so there may be two copies.
        let mut twice: BTreeSet<String> = moved
            .values()
            .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "item"))
            .map(|r| r.id.clone())
            .collect_set();
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            let mut queued: BTreeSet<String> =
                queue.iter().map(|q| q.purge.id.clone()).collect_set();
            twice.retain(|id| queued.contains(id) || !records.iter().any(|r| r.id == *id));
            for r in &records {
                // Queued even if never pushed: a push may be on its way right now.
                if queued.insert(r.id.clone()) {
                    queue.push(QueuedPurge {
                        purge: Purge {
                            space_id: r.space_id.clone(),
                            id: r.id.clone(),
                            // A move's purge: only of the version it copied (newer ones come back to it).
                            // An undone tick's: only of the version known here, or of none.
                            base_seq: match undone {
                                Some(_) if r.seq == 0 => Some(older_than(0)),
                                Some(_) => Some(r.seq),
                                None => base_seq.get(&r.id).copied().filter(|s| *s != 0),
                            },
                        },
                        copies: (!copies.is_empty()).then(|| copies.to_vec()),
                        joined: Vec::new(),
                        restored: false,
                        undone: undone.map(str::to_owned),
                        unsent: r.seq == 0,
                        trashed: r
                            .payload
                            .as_ref()
                            .filter(|p| has_own_trash(p))
                            .map(|p| time_of(p, "deletedAt"))
                            .filter(|t| !t.is_empty()),
                        gone_with: None,
                        left: false,
                    });
                }
            }
            queue
        })
        .await?;
        if !twice.is_empty() {
            self.update_queue::<String>(meta::MADE_TWICE, |mut list| {
                list.extend_from_slice(copies);
                list
            })
            .await?;
            self.look_at_moves(&twice.into_iter().collect::<Vec<_>>())
                .await?;
        }
        // A copy moved on that changes are still kept for (its list could only be viewed): they go
        // to the new one.
        let former: BTreeSet<&str> = moved
            .values()
            .filter_map(|r| r.payload.as_ref())
            .flat_map(former_ids_in)
            .collect_set();
        if !former.is_empty() {
            let mut kept = rescued_ids(&self.rescued().await?);
            kept.retain(|id| former.contains(id.as_str()));
            self.look_at_moves(&kept).await?;
        }
        let here = records.iter().map(|r| (r.id.clone(), None)).collect();
        self.swap_brought(&here, copies).await?;
        // Changed here since the move copied them (another tab, the user typing while a sync's move
        // ran): those changes go to the copy, like other devices' (keepForMoved; w8xUO174).
        self.remove_keeping(records, async |now: &[LocalRecord]| {
            self.keep_since_copied(now, &moved).await
        })
        .await
    }

    /// Keeps (Rescued) what changed in these records since a move copied them (`copied`, by ID).
    async fn keep_since_copied(
        &self,
        now: &[LocalRecord],
        copied: &IndexMap<String, &LocalRecord>,
    ) -> Result<()> {
        let at = ms(self.wall());
        let mut kept: Vec<Rescued> = Vec::new();
        for cur in now {
            let Some(was) = copied.get(&cur.id) else {
                continue;
            };
            let (Some(now_payload), Some(was_payload)) = (&cur.payload, &was.payload) else {
                continue;
            };
            // One copied before it was ever pushed has another device's edits too, where a sync
            // brought them in. The server hands those back as well (purge_as), and what's the same
            // in both is there once.
            let pulled = was.seq == 0 && !payloads_equal(now_payload, was_payload);
            if cur.rev == was.rev && !pulled {
                continue;
            }
            if let Some(changed) = changed_since(now_payload, was_payload, was.synced.as_ref())? {
                kept.push(Rescued {
                    id: cur.id.clone(),
                    space_id: cur.space_id.clone(),
                    key_id: cur.key_id.clone(),
                    payload: changed.payload,
                    synced: Some(changed.synced),
                    at,
                    context: None,
                    partial: Some(true),
                    local: Some(true),
                    copies: None,
                    restored: None,
                });
            }
        }
        if kept.is_empty() {
            return Ok(());
        }
        self.add_rescued(kept).await
    }

    /// Drops copies a move here made that the server never got, once each was merged into another
    /// one (`joined`: with that one's ID; `moved/join.rs`). Here only, no purge goes out: should
    /// one be on the server after all (sent this moment by another tab, or made under the same ID
    /// by another device), it stays there and comes back, so the task is there twice, not lost.
    /// `pulled`: how far their list was pulled when they weren't on the server yet.
    pub(crate) async fn drop_joined(
        &self,
        joined: &[(&LocalRecord, &str)],
        pulled: Option<u64>,
    ) -> Result<()> {
        // A move's history looks up the record it was moved from.
        self.history_written().await?;
        // First, so that the move's purge waits for the other one too.
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            for p in &mut queue {
                let copies = p.copies.iter().flatten().chain(&p.joined);
                let into = joined
                    .iter()
                    .filter(|(r, _)| copies.clone().any(|c| *c == r.id))
                    .map(|(_, into)| (*into).to_owned());
                let into: Vec<String> = into.collect();
                for id in into {
                    if !p.joined.contains(&id) {
                        p.joined.push(id);
                    }
                }
            }
            queue
        })
        .await?;
        let ids = joined
            .iter()
            .map(|(r, into)| (r.id.clone(), Some((*into).to_owned())));
        self.swap_brought(&ids.collect(), &[]).await?;
        let copied: IndexMap<String, &LocalRecord> =
            joined.iter().map(|(r, _)| (r.id.clone(), *r)).collect();
        let ids: Vec<String> = copied.keys().cloned().collect();
        let here = self.storage.get_many(&ids).await?;
        self.remove_keeping(
            here.into_iter().flatten().collect(),
            async |now: &[LocalRecord]| self.keep_since_copied(now, &copied).await,
        )
        .await?;
        let Some((r, _)) = joined.first() else {
            return Ok(());
        };
        // None: the list was never pulled.
        let pulled = pulled.unwrap_or(0);
        // Another tab sent one meanwhile and pulled past it: from before that again.
        let mut again = false;
        self.storage
            .update_meta(meta::CURSORS, &mut |saved| {
                again = false;
                let mut cursors: serde_json::Map<String, Value> =
                    serde_json::from_str(&saved?).ok()?;
                let cursor = cursors.get_mut(&r.space_id)?;
                if cursor.as_u64()? <= pulled {
                    return None;
                }
                *cursor = Value::from(pulled);
                again = true;
                serde_json::to_string(&cursors).ok()
            })
            .await?;
        if again {
            self.st().again = true;
        }
        Ok(())
    }

    /// `removeKeeping`: removes records here, after `keep` kept what's to be kept of them; one
    /// changed meanwhile (an edit landing while a sync drops it) goes through `keep` again as it
    /// is now, so that edit isn't lost (w8xUO174).
    pub(crate) async fn remove_keeping(
        &self,
        records: Vec<LocalRecord>,
        mut keep: impl AsyncFnMut(&[LocalRecord]) -> Result<()>,
    ) -> Result<()> {
        let mut next = records;
        while !next.is_empty() {
            keep(&next).await?;
            let revs: IndexMap<String, u64> = next.iter().map(|r| (r.id.clone(), r.rev)).collect();
            let revs: Vec<(String, u64)> = revs.into_iter().collect();
            let changed = self.storage.remove_unchanged(&revs).await?;
            next = self
                .storage
                .get_many(&changed)
                .await?
                .into_iter()
                .flatten()
                .collect();
        }
        Ok(())
    }

    /// `addRescued`: keeps these, in place of what was kept of the same records before (a local
    /// partial apart). Changes kept before go into these ([`with_before`]), or stay as a draft with
    /// an ID of its own: those made to another synced version, and where one of the two would lose
    /// something. However many there are: only the user lets a draft go. A partial is kept with the
    /// copies its queued purge names, and those of one it replaces ([`replaces`]).
    pub(crate) async fn add_rescued(&self, mut kept: Vec<Rescued>) -> Result<()> {
        if kept.iter().any(|k| k.partial == Some(true)) {
            let made: BTreeMap<String, Vec<String>> = self
                .queue::<QueuedPurge>(meta::PURGES)
                .await?
                .into_iter()
                .filter_map(|p| Some((p.purge.id, p.copies?)))
                .collect_map();
            for k in kept.iter_mut().filter(|k| k.partial == Some(true)) {
                k.copies = made.get(&k.id).cloned();
            }
        }
        {
            let mut st = self.st();
            for id in rescued_ids(&kept) {
                st.moves_to_check.insert(id);
            }
        }
        self.update_queue::<Rescued>(meta::RESCUED, |list| {
            let mut kept = kept.clone();
            for k in kept.iter_mut().filter(|k| k.partial == Some(true)) {
                let mut copies: IndexSet<String> = k.copies.iter().flatten().cloned().collect();
                for replaced in list.iter().filter(|b| replaces(k, b)) {
                    copies.extend(replaced.copies.iter().flatten().cloned());
                }
                k.copies = (!copies.is_empty()).then(|| copies.into_iter().collect());
            }
            let mut next: Vec<Rescued> = list
                .into_iter()
                .filter_map(|mut k| {
                    let mut stays = false;
                    for n in kept.iter_mut().filter(|n| replaces(n, &k)) {
                        if !changed_here(&k) || with_before(n, &k) {
                            return None;
                        }
                        stays = true;
                    }
                    if stays {
                        k.id = new_id(&mut ShellRandom(&self.shell));
                    }
                    Some(k)
                })
                .collect();
            next.extend(kept);
            next
        })
        .await
    }

    /// `deleteSpace`: deletes a list space with its records and keys, here now, elsewhere with
    /// the next sync. The keys (records in the personal space) go once the server has deleted the
    /// space: it may refuse (only the owner may delete), and the space then comes back and needs
    /// them.
    ///
    /// # Errors
    /// For the personal space, or when storage fails.
    pub async fn delete_space(&self, space_id: &str) -> Result<()> {
        if space_id == self.personal_space() {
            return Err(EngineError::Other(
                "The personal space can't be deleted".into(),
            ));
        }
        // A space the server doesn't have (never synced, or no server at all) is gone already. One
        // with a cursor is there, also when it isn't listed here yet (the app ended during its
        // first pull): it may be someone else's, and its keys gone on every device of the user's.
        let there = self.cursors().await?.get(space_id).is_some()
            || self.spaces().await?.iter().any(|s| s.id == space_id);
        if there {
            self.wait_with(space_id).await?;
        }
        self.update_queue::<String>(meta::SPACE_DELETES, |mut queue| {
            if !queue.iter().any(|id| id == space_id) {
                queue.push(space_id.to_owned());
            }
            queue
        })
        .await?;
        self.drop_space(space_id, false).await?;
        if !there {
            self.purge_keys(space_id).await?;
        }
        Ok(())
    }

    /// Has the purges of moves into this list wait for its deletion (`QueuedPurge.gone_with`)
    /// where a copy there isn't on the server yet, or one it was joined into has changes that
    /// aren't. The server may refuse the deletion (the list was handed over on another device
    /// meanwhile): the original is then all there is of the task (AfgZ1ESQ).
    async fn wait_with(&self, space_id: &str) -> Result<()> {
        let here = self.storage.by_space(space_id).await?;
        let unsent: BTreeSet<&str> = here
            .iter()
            .filter(|r| r.seq == 0 || r.dirty)
            .map(|r| r.id.as_str())
            .collect_set();
        let new = |id: &String| here.iter().any(|r| r.id == *id && r.seq == 0);
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            for p in &mut queue {
                if p.copies.iter().flatten().any(new)
                    || p.joined.iter().any(|id| unsent.contains(id.as_str()))
                {
                    p.gone_with = Some(space_id.to_owned());
                }
            }
            queue
        })
        .await
    }

    /// Takes back the moves into lists deleted for good here that stay on the server, or that the
    /// user isn't in any more (`stays`): what they moved is where it was, as with a list deleted
    /// elsewhere (`stay_unmoved`).
    async fn stay_where_it_was(&self, stays: impl Fn(&str) -> bool) -> Result<()> {
        let deleting = self.queue::<String>(meta::SPACE_DELETES).await?;
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;
        let lost: BTreeSet<String> = queue
            .iter()
            .filter(|p| p.waits_for(&deleting).is_some_and(&stays))
            .flat_map(|p| p.copies.iter().flatten().cloned())
            .collect_set();
        self.take_back(&queue, lost).await
    }

    /// `purgeKeys`: a deleted list's key records, and whom the user took for its owner
    /// (members.ts).
    pub(crate) async fn purge_keys(&self, space_id: &str) -> Result<()> {
        let mut keys: Vec<String> = Vec::new();
        let mut version = 1;
        loop {
            let id = self.key_record_id(space_id, version).await?;
            if self.personal_record(&id).await?.is_none() {
                break;
            }
            keys.push(id);
            version += 1;
        }
        // After the key records, as TS derives `ownerRecordId` there (its `idKey` call).
        let id_key = self.id_key().await?;
        let owner = record_ids::owner(id_key.as_slice(), space_id)?;
        if self.personal_record(&owner).await?.is_some() {
            keys.push(owner);
        }
        let profile = record_ids::profile_key(id_key.as_slice(), space_id)?;
        if self.personal_record(&profile).await?.is_some() {
            keys.push(profile);
        }
        if !keys.is_empty() {
            self.purge(&keys, &[], &[]).await?;
        }
        self.keys_changed();
        Ok(())
    }

    /// `updateQueue`: changes a queue in one storage transaction: purges, pushes and other tabs
    /// read and write the same queues, and a plain read-then-write could drop what another one
    /// added meanwhile. `f` may run again when the storage retries, so it takes the queue as it
    /// finds it.
    pub(crate) async fn update_queue<Q: Serialize + DeserializeOwned>(
        &self,
        key: &str,
        mut f: impl FnMut(Vec<Q>) -> Vec<Q>,
    ) -> Result<()> {
        let mut failed: Option<EngineError> = None;
        self.storage
            .update_meta(key, &mut |saved: Option<String>| {
                failed = None;
                changed_queue(saved.as_deref(), &mut f).unwrap_or_else(|e| {
                    failed = Some(e);
                    None
                })
            })
            .await?;
        failed.map_or(Ok(()), Err)
    }

    /// `dropSpace`: drops a space's records here, and has those come in that had to give way to
    /// them (`let_in`). `keep`: it went elsewhere (deleted on another
    /// device, or this user left or was removed), so what was changed in it here and never synced
    /// is kept (Rescued), as with a purge (70gVtpZq), and what was moved into it stays where it
    /// was (`stay_unmoved`).
    pub(crate) async fn drop_space(&self, space_id: &str, keep: bool) -> Result<()> {
        // First, as this may be cut off: in the list again by then, the user has it all pulled.
        self.pull_from_the_start(&[space_id.to_owned()]).await?;
        let records = self.storage.by_space(space_id).await?;
        self.note_left(&records, keep).await?;
        if keep {
            self.stay_unmoved(&records).await?;
        } else {
            let ids = records.iter().map(|r| (r.id.clone(), None)).collect();
            self.swap_brought(&ids, &[]).await?;
        }
        let going: BTreeSet<String> = records.iter().map(|r| r.id.clone()).collect_set();
        self.remove_keeping(records, async |now: &[LocalRecord]| {
            if keep {
                self.keep_changed(now, &going, false).await
            } else {
                Ok(())
            }
        })
        .await?;
        self.update_queue::<CarriedText>(meta::CARRIED_TEXTS, |mut list| {
            list.retain(|t| t.space_id != space_id);
            list
        })
        .await?;
        self.let_in(space_id).await
    }

    /// What a move here copied into a list that's gone before the copies got to the server (`going`:
    /// the list's records) stays where it was: its purge isn't sent, and its list is pulled again
    /// from the start, as it's gone here. The purge would delete it for everyone in the old list,
    /// with nothing but a draft on this device left of it (4ee1beFJ).
    async fn stay_unmoved(&self, going: &[LocalRecord]) -> Result<()> {
        let lost: BTreeSet<String> = going
            .iter()
            .filter(|r| r.seq == 0)
            .map(|r| r.id.clone())
            .collect_set();
        if lost.is_empty() {
            return Ok(());
        }
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;
        self.take_back(&queue, lost).await
    }

    /// Notes in the queued purges of moves into a list that goes (`going`: its records) whether it
    /// went away for this user (`left`), for those moved on from there too.
    async fn note_left(&self, going: &[LocalRecord], left: bool) -> Result<()> {
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            let mut gone: BTreeSet<String> = going.iter().map(|r| r.id.clone()).collect_set();
            loop {
                let had = gone.len();
                for p in &mut queue {
                    if p.copies
                        .iter()
                        .flatten()
                        .chain(&p.joined)
                        .any(|c| gone.contains(c))
                    {
                        p.left = left;
                        gone.insert(p.purge.id.clone());
                    }
                }
                if gone.len() == had {
                    return queue;
                }
            }
        })
        .await
    }

    /// The copies of moves whose list went away for this user, where somebody changed what was moved
    /// since, or put something on it: their change would go with the purge, and there's no copy to
    /// bring it to. Not where a copy is here, or all were deleted for good: then it goes as asked.
    async fn left_with_news(&self, queue: &[&QueuedPurge]) -> Result<Vec<String>> {
        let mut lost = Vec::new();
        for p in queue.iter().filter(|p| p.left) {
            let id = &p.purge.id;
            let changed =
                |k: &Rescued| k.id == *id && k.partial == Some(true) && k.local != Some(true);
            if !self.rescued().await?.iter().any(changed)
                && self
                    .storage
                    .children_of(std::slice::from_ref(id))
                    .await?
                    .is_empty()
            {
                continue;
            }
            let copies: Vec<String> = p
                .copies
                .iter()
                .flatten()
                .chain(&p.joined)
                .cloned()
                .collect();
            let gone = self.purged_ids().await?;
            if copies.iter().any(|c| !gone.contains(c))
                && self
                    .storage
                    .get_many(&copies)
                    .await?
                    .iter()
                    .all(Option::is_none)
            {
                lost.extend(copies);
            }
        }
        Ok(lost)
    }

    /// Of `ids`, changed by somebody else with no copy to bring that to (`rejoin_moved`): keeps
    /// those of `left_with_news` where they are.
    pub(crate) async fn stay_with_news(&self, ids: &BTreeSet<String>) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;
        let of: Vec<&QueuedPurge> = queue.iter().filter(|p| ids.contains(&p.purge.id)).collect();
        let lost = self.left_with_news(&of).await?;
        self.take_back(&queue, lost.into_iter().collect_set()).await
    }

    /// The same for a move whose copies were dropped before its purge was queued (a sync ran in
    /// the middle of it), or by a version that didn't do `stay_unmoved` yet: a copy that isn't
    /// here, wasn't moved on and is kept as a draft had changes the server didn't have. (Mostly
    /// all of it. If only an edit was missing there, the task is in both lists: better than in
    /// neither.) And for one of `left_with_news`.
    /// Whether it took any back out of this `queue`.
    async fn stay_with_draft(&self, queue: &[QueuedPurge]) -> Result<bool> {
        let copies: BTreeSet<&String> = queue
            .iter()
            .flat_map(|p| p.copies.iter().flatten())
            .filter(|c| !queue.iter().any(|p| p.purge.id == **c))
            .collect_set();
        if copies.is_empty() {
            return Ok(false);
        }
        let mut lost: BTreeSet<String> = self
            .queue::<Rescued>(meta::RESCUED)
            .await?
            .into_iter()
            .filter(|k| k.partial != Some(true) && k.local != Some(true))
            .filter(|k| k.context != Some(true) && copies.contains(&k.id))
            .map(|k| k.id)
            .collect_set();
        lost.extend(
            self.left_with_news(&queue.iter().collect::<Vec<_>>())
                .await?,
        );
        let ids: Vec<String> = lost.iter().cloned().collect();
        for here in self.storage.get_many(&ids).await?.into_iter().flatten() {
            lost.remove(&here.id);
        }
        if lost.is_empty() {
            return Ok(false);
        }
        self.take_back(queue, lost).await?;
        Ok(true)
    }

    /// Takes back the moves in the purge `queue` that made these copies, `lost` before they got to
    /// the server.
    async fn take_back(&self, queue: &[QueuedPurge], mut lost: BTreeSet<String>) -> Result<()> {
        let mut stay: IndexMap<String, String> = IndexMap::new();
        // One moved on from here before it got there takes what it was copied from along.
        loop {
            let more: Vec<&QueuedPurge> = queue
                .iter()
                .filter(|p| !stay.contains_key(&p.purge.id))
                .filter(|p| p.copies.iter().flatten().any(|c| lost.contains(c)))
                .collect();
            if more.is_empty() {
                break;
            }
            for p in more {
                // (One the server has is what's left of the move that made it.)
                if p.purge.base_seq.is_none() {
                    lost.insert(p.purge.id.clone());
                }
                stay.insert(p.purge.id.clone(), p.purge.space_id.clone());
            }
        }
        if stay.is_empty() {
            return Ok(());
        }
        // First, so that a sync that ends in between still pulls them.
        let spaces: BTreeSet<String> = stay.values().cloned().collect_set();
        self.st().start_over.extend(spaces.iter().cloned());
        self.refetch(&spaces.into_iter().collect::<Vec<_>>())
            .await?;
        self.st().purged_here.retain(|id, _| !stay.contains_key(id));
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
            list.into_iter()
                .filter(|b| !stay.contains_key(&b.id))
                .collect()
        })
        .await?;
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            queue
                .into_iter()
                .filter(|p| !stay.contains_key(&p.purge.id))
                .collect()
        })
        .await
    }

    /// Notes (`moves_to_check`) check-ins that stay when their routine goes (one of `going`), by their
    /// own ID: they came while it was here, and its copy may have been here even longer, so nothing
    /// else says to look at them (`checkins_left_behind`, AfgZ1ESQ).
    pub(super) async fn note_checkins_of(
        &self,
        going: &[LocalRecord],
        goes_too: impl Fn(&str) -> bool,
    ) -> Result<()> {
        let habit = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| type_of(p) == "habit");
        for routine in going.iter().filter(habit) {
            let logs = self.storage.habit_logs(&routine.space_id, &routine.id);
            for log in logs.await? {
                let of_it = log.payload.as_ref().is_some_and(|p| {
                    type_of(p) == "habitLog"
                        && str_field(fields_of(p), "habit") == Some(&routine.id)
                });
                if of_it && !goes_too(&log.id) {
                    self.st().moves_to_check.insert(log.id);
                }
            }
        }
        Ok(())
    }

    /// `dropPurged`: drops local copies of records purged on the server; returns the ones it had.
    /// Changes made here that the server didn't have are kept (Rescued), not dropped with them.
    pub(crate) async fn drop_purged(&self, purged: &[PurgedRecord]) -> Result<Vec<Purge>> {
        if purged.is_empty() {
            return Ok(Vec::new());
        }
        self.st().none_freed = false;
        let mut had = Vec::new();
        let mut records = Vec::new();
        // Moved here too, and gone where it was: another device moved it, maybe to the same list
        // (`moved/join.rs`).
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;
        self.st().moves_to_check.extend(
            queue
                .into_iter()
                .filter(|q| q.copies.is_some() && purged.iter().any(|p| p.id == q.purge.id))
                .map(|q| q.purge.id),
        );
        let reviving = self.reviving().await?;
        let may_write = self.may_write().await?;
        for p in purged {
            let Some(cur) = self.storage.get(&p.id).await? else {
                continue;
            };
            if cur.space_id != p.space_id {
                continue;
            }
            // Brought by a restore: it comes back under a new ID (`revive`), and stays till then.
            if !reviving.is_empty() && Self::revives(&cur, &reviving, &may_write) {
                self.st().to_revive.insert(p.id.clone(), p.clone());
                continue;
            }
            had.push(Purge {
                space_id: p.space_id.clone(),
                id: p.id.clone(),
                base_seq: None,
            });
            if cur
                .payload
                .as_ref()
                .is_some_and(|p| matches!(type_of(p), "item" | "habit" | "habitLog"))
            {
                self.st().moves_to_check.insert(cur.id.clone());
            }
            records.push(cur);
        }
        // A task kept for a comment that goes now, too: nothing to keep it for (`rejoin_moved`).
        let on: Vec<&str> = records
            .iter()
            .filter_map(|r| r.payload.as_ref())
            .filter(|p| type_of(p) == "comment")
            .filter_map(|p| str_field(fields_of(p), "item"))
            .collect();
        if !on.is_empty() {
            let kept = self.rescued().await?;
            let kept = kept.into_iter().filter(|k| k.context == Some(true));
            let ids = kept.map(|k| k.id).filter(|id| on.contains(&id.as_str()));
            self.st().moves_to_check.extend(ids);
        }
        self.note_checkins_of(&records, |id| purged.iter().any(|p| p.id == id))
            .await?;
        // A list made here that the server never had, and whose key was deleted for good: it's one
        // another device brought back and deleted since (`bring_back_restored`), gone too. (Only
        // a copy has a base before the server had it: one restored from a backup stays.)
        let keyless: Vec<String> = records
            .iter()
            .filter_map(|r| r.payload.as_ref())
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("key"))
            .filter_map(|p| p.get("spaceId")?.as_str().map(str::to_owned))
            .collect();
        // Before they're gone here: pulled again, they'd no longer be found.
        self.store_moves_to_check().await?;
        let going: BTreeSet<String> = had.iter().map(|h| h.id.clone()).collect_set();
        self.remove_keeping(records, async |now: &[LocalRecord]| {
            self.keep_changed(now, &going, true).await
        })
        .await?;
        for list in keyless {
            if self
                .storage
                .get(&list)
                .await?
                .is_some_and(|l| l.seq == 0 && l.synced.is_some())
            {
                self.drop_space(&list, true).await?;
            }
        }
        Ok(had)
    }

    /// `keepChanged`: keeps (Rescued) what was changed here in these records, about to be
    /// dropped, and the task of a kept comment if it goes too (`going`) and wasn't changed here:
    /// what the comment was on. So is the task of a comment written here that stays
    /// ([`Self::commented_here`]). `deleted`: the server says they were deleted, so it had them,
    /// and one whose first push got no answer has what that sent as its synced version.
    pub(crate) async fn keep_changed(
        &self,
        records: &[LocalRecord],
        going: &BTreeSet<String>,
        deleted: bool,
    ) -> Result<()> {
        let mut kept: Vec<Rescued> = Vec::new();
        let at = ms(self.wall());
        let mut lost: Vec<String> = Vec::new();
        let taken_back = self.queue::<String>(meta::TAKEN_BACK).await?;
        let mut restored = self.restored_times().await?;
        for cur in records {
            let Some(payload) = cur.payload.as_ref().filter(|_| cur.dirty) else {
                continue;
            };
            // Copied with its list (`bring_back_restored`), not changed here.
            if cur.seq == 0 && cur.synced.as_ref().is_some_and(|was| as_base(payload, was)) {
                continue;
            }
            // Only taken back here: nobody misses it.
            if only_taken_back(&taken_back, cur)? {
                continue;
            }
            if rescued_type(payload) {
                kept.push(Rescued {
                    id: cur.id.clone(),
                    space_id: cur.space_id.clone(),
                    key_id: cur.key_id.clone(),
                    payload: payload.clone(),
                    synced: (cur.synced.clone())
                        .or_else(|| deleted.then(|| self.last_sent(&cur.id)).flatten()),
                    at,
                    context: None,
                    partial: None,
                    local: None,
                    copies: None,
                    restored: restored.remove(&cur.id).filter(|_| cur.seq == 0),
                });
            } else {
                let kind = payload
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("undefined");
                lost.push(format!("{} ({kind})", cur.id));
            }
        }
        // Drafts hold only tasks, comments and habits: say what else goes unsynced (IDs only).
        if !lost.is_empty() {
            self.shell.warn(&format!(
                "dropping unsynced changes of {}: {}",
                lost.len(),
                lost.join(", ")
            ));
        }
        let before = if going.is_empty() {
            Vec::new()
        } else {
            self.rescued().await?
        };
        // (One kept before too: its deletion came first, and its task's goes now.)
        let mut comments: Vec<String> = kept
            .iter()
            .chain(&before)
            .map(|k| &k.payload)
            .filter(|p| type_of(p) == "comment")
            .filter_map(|p| str_field(fields_of(p), "item").map(str::to_owned))
            .collect();
        if deleted {
            comments.extend(self.commented_here(records, going).await?);
        }
        // A draft of the task from before (its changes were too large for it) shows the comment, and
        // keeps its ID, by which it follows the task (`add_rescued`).
        let drafts: BTreeSet<&str> = before
            .iter()
            .filter(|k| changed_here(k))
            .map(|k| k.id.as_str())
            .collect_set();
        for item in comments {
            if kept.iter().any(|o| o.id == item) || drafts.contains(item.as_str()) {
                continue;
            }
            let Some(task) = self.storage.get(&item).await? else {
                continue;
            };
            let Some(payload) = task
                .payload
                .as_ref()
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
            else {
                continue;
            };
            if !going.contains(&task.id) {
                continue;
            }
            kept.push(Rescued {
                id: task.id.clone(),
                space_id: task.space_id.clone(),
                key_id: task.key_id.clone(),
                payload: payload.clone(),
                synced: Some(task.synced.clone().unwrap_or_else(|| payload.clone())),
                at,
                context: Some(true),
                partial: None,
                local: None,
                copies: None,
                restored: None,
            });
        }
        if !kept.is_empty() {
            self.add_rescued(kept).await?;
        }
        Ok(())
    }

    /// Those of `records` (tasks about to go) with a comment written here that stays: it didn't go
    /// with its task (`going`), as whoever deleted that hadn't seen it, and without the task it
    /// would show nowhere (Kw8dzUlF). Not one deleted here.
    ///
    /// One the server has already (its text's time tells the device that wrote it) only counts
    /// while the task was out of the trash here: emptying the trash brings up no old comments.
    async fn commented_here(
        &self,
        records: &[LocalRecord],
        going: &BTreeSet<String>,
    ) -> Result<Vec<String>> {
        let set = |p: &Obj, name: &str| fields_of(p).get(name).is_some_and(|v| !v.is_null());
        // The tasks, and whether each is in the trash.
        let tasks: BTreeMap<&str, bool> = records
            .iter()
            .filter_map(|r| Some((r.id.as_str(), r.payload.as_ref()?)))
            .filter(|(_, p)| type_of(p) == "item")
            .map(|(id, p)| (id, set(p, "deletedAt")))
            .collect_map();
        if tasks.is_empty() {
            return Ok(Vec::new());
        }
        let ids: Vec<String> = tasks.keys().map(|id| (*id).to_owned()).collect();
        let below = self.storage.children_of(&ids).await?;
        Ok(below
            .iter()
            .filter(|r| !going.contains(&r.id))
            .filter_map(|r| self.written_here(r, &tasks))
            .map(str::to_owned)
            .collect())
    }

    /// The task of `r`, a comment written here, if that keeps it (`tasks`: each task, and whether
    /// it's in the trash).
    pub(crate) fn written_here<'r>(
        &self,
        r: &'r LocalRecord,
        tasks: &BTreeMap<&str, bool>,
    ) -> Option<&'r str> {
        let p = r.payload.as_ref()?;
        if type_of(p) != "comment" || !fields_of(p).get("deletedAt").is_none_or(Value::is_null) {
            return None;
        }
        let on = str_field(fields_of(p), "item")?;
        let trashed = *tasks.get(on)?;
        // (Not one only sent again as it was, `touch`.)
        let unsent = r.dirty && !r.synced.as_ref().is_some_and(|was| as_base(p, was));
        let sent_from_here = || {
            let t = crate::hlc::parse_hlc(&time_of(p, "body"));
            t.is_ok_and(|t| t.device == self.device())
        };
        (unsent || !trashed && sent_from_here()).then_some(on)
    }

    /// `forgetRescued`: lets kept records go (rescued): brought over, or let go of by the user.
    ///
    /// # Errors
    /// When storage fails or holds something else.
    pub async fn forget_rescued(&self, ids: &[String]) -> Result<()> {
        self.update_queue::<Rescued>(meta::RESCUED, |list| {
            list.into_iter().filter(|k| !ids.contains(&k.id)).collect()
        })
        .await
    }

    /// As [`Self::forget_rescued`], for what was brought over: only as it was then. What a sync (also
    /// of another tab) kept of the same record meanwhile stays, and is looked at next: its version
    /// counts as seen, so it wouldn't be kept again. `still`: what stays in place of one of them.
    pub(crate) async fn forget_brought(
        &self,
        brought: &[Rescued],
        still: &[Rescued],
    ) -> Result<()> {
        let mut newer: Vec<Rescued> = Vec::new();
        self.update_queue::<Rescued>(meta::RESCUED, |mut list| {
            list.retain(|k| !brought.contains(k));
            newer = list
                .iter()
                .filter(|k| brought.iter().any(|b| b.id == k.id && b.local == k.local))
                .cloned()
                .collect();
            let stay = still
                .iter()
                .filter(|s| !newer.iter().any(|k| replaces(k, s)));
            list.extend(stay.cloned());
            list
        })
        .await?;
        self.look_at_moves(&rescued_ids(&newer)).await
    }

    /// `rejoinMoved`: brings over what moves left behind, if a sync step found something to look
    /// at (`moves_to_check`): [`crate::moved::rejoin_moved`]. Its failure is only warned about,
    /// as in TS. Whether it went through (or had nothing to do).
    pub(crate) async fn rejoin_moved(&self) -> bool {
        let ids: Vec<String> = {
            let mut st = self.st();
            if st.moves_to_check.is_empty() {
                return true;
            }
            let ids: Vec<String> = std::mem::take(&mut st.moves_to_check).into_iter().collect();
            st.moves_looked_at.extend(ids.iter().cloned());
            ids
        };
        let looked = Box::pin(crate::moved::rejoin_moved(self, Some(&ids))).await;
        self.st().moves_looked_at.retain(|id| !ids.contains(id));
        if let Err(e) = looked {
            // Kept and left where they are: looked at again with the next sync that finds something.
            self.st().moves_to_check.extend(ids);
            self.shell.warn(&format!(
                "what a move left behind was not brought over: {e}"
            ));
            return false;
        }
        if let Err(e) = self.moves_checked(&ids).await {
            // Only looked at once more after a restart.
            self.shell
                .warn(&format!("the moves looked at stay noted: {e}"));
        }
        true
    }

    /// [`Self::rejoin_moved`] for the push that follows, which sends only the copies this has looked
    /// at. What the user does looks at moves too, and may be in the middle of it: this doesn't take
    /// that as done, or the push would send a copy just before it's joined to another device's, and
    /// the task would be in the list twice (5bWC3Ssr). Nor is a copy that waits from before (a sync
    /// that was cut off, a start of the app since) taken as looked at: this looks at what it was made
    /// of. `wait`: other copies aren't sent yet.
    pub(crate) async fn rejoin_before_push(&self, wait: bool) -> Result<bool> {
        let mut looked = None;
        let mut from = Vec::new();
        if wait {
            let mut made = self.made_here().await?;
            // (What they were made of is among the moves to check since they waited.)
            made.append(&mut self.st().copies_waited);
            let ids: Vec<String> = made.iter().cloned().collect();
            for r in self.storage.get_many(&ids).await?.iter().flatten() {
                if r.seq == 0 {
                    from.extend(crate::moved::former_ids(r).last().map(str::to_owned));
                }
            }
            looked = Some(made);
        }
        {
            let mut st = self.st();
            st.copies_looked_at = looked;
            st.moves_to_check.extend(from);
            let looking = st.moves_looked_at.clone();
            st.moves_to_check.extend(looking);
        }
        Ok(self.rejoin_moved().await)
    }

    /// Of `dirty`, the copies moves here made since the sync last looked ([`Self::rejoin_before_push`]),
    /// those of a move that isn't through included, and what is on one of them. The next look is at
    /// them.
    pub(crate) async fn copies_to_look_at(
        &self,
        dirty: &[LocalRecord],
    ) -> Result<BTreeSet<String>> {
        let mut waiting = BTreeSet::new();
        let Some(looked) = self.st().copies_looked_at.clone() else {
            return Ok(waiting);
        };
        let new = |r: &&LocalRecord| r.seq == 0 && !looked.contains(&r.id);
        if !dirty.iter().any(|r| new(&r)) {
            return Ok(waiting);
        }
        // In this order: a move is among the purges before it's forgotten as begun.
        let mut made = crate::repo::items::copies_being_made(self).await?;
        made.extend(self.made_here().await?);
        for r in dirty.iter().filter(new) {
            // One a look makes isn't noted as begun: known by its ID.
            if made.contains(&r.id) || crate::moved::made_by_a_look(r)? {
                let from = crate::moved::former_ids(r).map(str::to_owned);
                self.st().moves_to_check.extend(from);
                waiting.insert(r.id.clone());
            }
        }
        self.st()
            .copies_waited
            .extend((waiting.iter().filter(|id| !made.contains(*id))).cloned());
        // What is on what is on them too, in whatever order they are here.
        let mut on: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        if !waiting.is_empty() {
            for r in dirty {
                if let Some(under) = crate::moved::ref_of(r) {
                    on.entry(under).or_default().push(&r.id);
                }
            }
        }
        let mut next: Vec<String> = waiting.iter().cloned().collect();
        while let Some(id) = next.pop() {
            for id in on.remove(id.as_str()).unwrap_or_default() {
                if waiting.insert(id.to_owned()) {
                    next.push(id.to_owned());
                }
            }
        }
        Ok(waiting)
    }

    /// Finishes the moves cut off before this start ([`crate::repo::items::finish_cut_moves`]),
    /// noting those that wait for a pull. A failure is only warned about: the next pull or start does
    /// it.
    pub(crate) async fn finish_cut_moves(&self, waited: Option<&[Vec<String>]>) {
        match Box::pin(crate::repo::items::finish_cut_moves(self, waited)).await {
            Ok(wait) => self.st().cut_moves.extend(wait),
            Err(e) => {
                let again = waited.unwrap_or_default().iter().cloned();
                self.st().cut_moves.extend(again);
                self.shell.warn(&format!(
                    "a move cut off before is still in both lists: {e}"
                ));
            }
        }
    }

    /// Has the next sync look for what the move of these tasks left behind.
    pub(crate) async fn look_at_moves(&self, ids: &[String]) -> Result<()> {
        self.st().moves_to_check.extend(ids.iter().cloned());
        self.store_moves_to_check().await
    }

    /// What moves here made and the server didn't have when they did: the copies queued purges wait
    /// for, and those of tasks moved twice at once. Not those from before the server was restored
    /// from a dump, where one that was on it looks as if it never had been.
    pub(crate) async fn made_here(&self) -> Result<BTreeSet<String>> {
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;
        let twice = self.queue::<String>(meta::MADE_TWICE).await?;
        Ok(queue
            .into_iter()
            .filter(|q| !q.restored)
            .filter_map(|q| q.copies)
            .flatten()
            .chain(twice)
            .collect_set())
    }

    /// Forgets those of `made` ([`Self::made_here`]) that aren't in `waiting`: they got to the
    /// server, or are gone.
    pub(crate) async fn forget_made(
        &self,
        made: &[String],
        waiting: &BTreeSet<&str>,
    ) -> Result<()> {
        let done = |id: &String| made.contains(id) && !waiting.contains(id.as_str());
        if !self
            .queue::<String>(meta::MADE_TWICE)
            .await?
            .iter()
            .any(done)
        {
            return Ok(());
        }
        self.update_queue::<String>(meta::MADE_TWICE, |mut list| {
            list.retain(|id| !done(id));
            list
        })
        .await
    }

    /// Notes `moves_to_check` in storage too, for an app closed before it looked.
    pub(crate) async fn store_moves_to_check(&self) -> Result<()> {
        let ids = self.st().moves_to_check.clone();
        if ids.is_empty() {
            return Ok(());
        }
        self.update_queue::<String>(meta::MOVES_TO_CHECK, |mut list| {
            list.retain(|id| !ids.contains(id));
            list.extend(ids.iter().cloned());
            list
        })
        .await
    }

    /// Takes the moves looked at out of storage again, but for those to look at once more.
    async fn moves_checked(&self, ids: &[String]) -> Result<()> {
        if self.queue::<String>(meta::MOVES_TO_CHECK).await?.is_empty() {
            return Ok(());
        }
        let again = self.st().moves_to_check.clone();
        let ids: BTreeSet<&str> = ids
            .iter()
            .filter(|id| !again.contains(*id))
            .map(String::as_str)
            .collect_set();
        self.update_queue::<String>(meta::MOVES_TO_CHECK, |mut list| {
            list.retain(|id| !ids.contains(id.as_str()));
            list
        })
        .await
    }

    /// `deletionLog`: the deletion log `key` holds, without entries older than `DELETION_LOG_MS`
    /// (and without their `at`).
    pub(crate) async fn deletion_log<E: DeserializeOwned>(&self, key: &str) -> Result<Vec<E>> {
        let since = ms(self.wall()) - DELETION_LOG_MS;
        Ok(self
            .queue::<Logged<E>>(key)
            .await?
            .into_iter()
            .filter(|e| e.at >= since)
            .map(|e| e.entry)
            .collect())
    }

    /// The IDs of what this device knows was deleted for good lately.
    pub(crate) async fn purged_ids(&self) -> Result<BTreeSet<String>> {
        let log = self.deletion_log::<Purge>(meta::PURGE_LOG).await?;
        Ok(log.into_iter().map(|p| p.id).collect_set())
    }

    /// `addToLog`: adds entries to a deletion log (the newest time wins for an ID), pruning old
    /// ones. `id_of` is the entry's `id`.
    pub(crate) async fn add_to_log<E: Serialize + DeserializeOwned + Clone>(
        &self,
        key: &str,
        entries: &[E],
        id_of: impl Fn(&E) -> &str,
    ) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let at = ms(self.wall());
        let since = at - DELETION_LOG_MS;
        let ids: BTreeSet<&str> = entries.iter().map(&id_of).collect_set();
        self.update_queue::<Logged<E>>(key, |log| {
            let mut next: Vec<Logged<E>> = log
                .into_iter()
                .filter(|e| e.at >= since && !ids.contains(id_of(&e.entry)))
                .collect();
            next.extend(entries.iter().map(|e| Logged {
                entry: e.clone(),
                at,
            }));
            next
        })
        .await
    }

    /// `logPurges`
    pub(crate) async fn log_purges(&self, purges: &[Purge]) -> Result<()> {
        self.add_to_log(meta::PURGE_LOG, purges, |p| p.id.as_str())
            .await
    }

    /// `logSpaceDeletes`
    pub(crate) async fn log_space_deletes(&self, ids: &[String]) -> Result<()> {
        let entries: Vec<SpaceId> = ids.iter().map(|id| SpaceId { id: id.clone() }).collect();
        self.add_to_log(meta::SPACE_DELETE_LOG, &entries, |e| e.id.as_str())
            .await
    }

    /// `pushDeletions`: sends queued purges and space deletions. Where the server refuses them as
    /// malformed (400), fewer at a time, down to the one it refuses, which is set aside
    /// (`State::refused_purges`, `State::refused_spaces`): one of them would stop every change on
    /// this device from syncing (z5Xz05bv). Past `MAX_REFUSED` of them it isn't about single
    /// ones: the refusal fails the sync. A purge that comes back as a conflict `MAX_PUSH_ROUNDS` times waits for the next sync.
    pub(crate) async fn push_deletions(&self) -> Result<()> {
        let mut conflicts: BTreeMap<String, usize> = BTreeMap::new();
        let mut at_most = MAX_PUSH_RECORDS;
        let mut spaces_at_most = MAX_PUSH_SPACE_DELETES;
        let mut split = false;
        let now = self.wall();
        self.st()
            .refused_purges
            .retain(|_, at| (0..REFUSED_MS).contains(&now.saturating_sub(*at)));
        // (Nor one no longer queued: the list was deleted elsewhere meanwhile.)
        let deleting = self.queue::<String>(meta::SPACE_DELETES).await?;
        self.st().refused_spaces.retain(|id, at| {
            deleting.contains(id) && (0..REFUSED_MS).contains(&now.saturating_sub(*at))
        });
        loop {
            let queued = self.queue::<QueuedPurge>(meta::PURGES).await?;
            let waiting = self.copies_not_pushed(&queued).await?;
            // Each round, and after looking for the copies: one dropped meanwhile isn't there, but
            // its draft is.
            if self.stay_with_draft(&queued).await? {
                continue;
            }
            let undone: BTreeSet<String> = queued
                .iter()
                .filter(|p| p.undone.is_some() || p.unsent)
                .map(|p| p.purge.id.clone())
                .collect_set();
            let purges: Vec<Purge> = {
                let st = self.st();
                queued
                    .iter()
                    .filter(|p| {
                        !st.held_purges.contains(&p.purge.id)
                            && !st.refused_purges.contains_key(&p.purge.id)
                            && !waiting.contains(&p.purge.id)
                    })
                    .take(at_most)
                    .map(as_sent)
                    .collect()
            };
            // Purges sent fewer at a time go without them.
            let spaces: Vec<String> = if split && !purges.is_empty() {
                Vec::new()
            } else {
                let queued = self.queue::<String>(meta::SPACE_DELETES).await?;
                let st = self.st();
                queued
                    .into_iter()
                    .filter(|id| !st.refused_spaces.contains_key(id))
                    .take(spaces_at_most)
                    .collect()
            };
            if purges.is_empty() && spaces.is_empty() {
                return Ok(());
            }
            let sent = self
                .transport()
                .push(&PushRequest {
                    push_id: None,
                    protocol: None,
                    records: Vec::new(),
                    purges: purges.clone(),
                    delete_spaces: spaces.clone(),
                })
                .await;
            let res = match (sent, purges.as_slice()) {
                (Ok(res), _) => {
                    at_most = (at_most * 2).min(MAX_PUSH_RECORDS);
                    spaces_at_most = (spaces_at_most * 2).min(MAX_PUSH_SPACE_DELETES);
                    res
                }
                // (With a space's deletion beside it, it may be that one: the purge goes alone.)
                (Err(err @ TransportError::Http { status: 400, .. }), [one])
                    if spaces.is_empty() =>
                {
                    {
                        let mut st = self.st();
                        if st.refused_purges.len() >= MAX_REFUSED {
                            return Err(err.into());
                        }
                        st.refused_purges.insert(one.id.clone(), now);
                    }
                    self.shell.warn(&format!(
                        "the server refused the purge of {}: {err}",
                        one.id
                    ));
                    at_most = MAX_PUSH_RECORDS;
                    continue;
                }
                (Err(TransportError::Http { status: 400, .. }), [_, ..]) => {
                    at_most = (purges.len() / 2).max(1);
                    split = true;
                    continue;
                }
                // Only lists' deletions.
                (Err(err @ TransportError::Http { status: 400, .. }), []) => {
                    if let [one] = spaces.as_slice() {
                        {
                            let mut st = self.st();
                            if st.refused_spaces.len() >= MAX_REFUSED {
                                return Err(err.into());
                            }
                            st.refused_spaces.insert(one.clone(), now);
                        }
                        self.shell.warn(&format!(
                            "the server refused the deletion of list {one}: {err}"
                        ));
                        spaces_at_most = MAX_PUSH_SPACE_DELETES;
                    } else {
                        spaces_at_most = (spaces.len() / 2).max(1);
                    }
                    continue;
                }
                (Err(err), _) => return Err(err.into()),
            };
            // A move's purge of a record written since the version it copied: what changed goes to
            // the copy, and the purge goes again, of the version now known. One whose newer version
            // this device can't read yet waits for the next sync, of the version it copied.
            let mut unread = self.keep_for_moved(&res.conflicts).await?;
            let ticked = self.leave_ticked(&res.conflicts).await?;
            unread.extend(ticked.unread);
            // From here, not with a pull: one may have passed them already, before their list's key.
            self.receive(&ticked.stay).await?;
            {
                let mut st = self.st();
                for id in &unread {
                    st.held_purges.insert(id.clone());
                }
                for r in &res.conflicts {
                    let rounds = conflicts.entry(r.id.clone()).or_default();
                    *rounds += 1;
                    if *rounds >= MAX_PUSH_ROUNDS {
                        st.held_purges.insert(r.id.clone());
                    }
                }
            }
            // TS spreads `base_seq` into the stored purge (`{ ...p, base_seq }`), after `copies`
            // when it had none; QueuedPurge writes it before `copies`. Only the stored JSON's key
            // order differs (read back by key, never compared).
            let again: IndexMap<&str, u64> = res
                .conflicts
                .iter()
                .map(|r| (r.id.as_str(), r.seq))
                .collect();
            self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
                queue
                    .into_iter()
                    .map(|mut p| {
                        if let Some(seq) = again.get(p.purge.id.as_str())
                            && !unread.contains(&p.purge.id)
                        {
                            p.purge.base_seq = Some(*seq);
                        }
                        p
                    })
                    .collect()
            })
            .await?;
            // Purges queued meanwhile stay queued.
            let sent_purges: BTreeSet<&str> = purges
                .iter()
                .filter(|p| !again.contains_key(p.id.as_str()))
                .map(|p| p.id.as_str())
                .collect_set();
            {
                let mut st = self.st();
                for id in &sent_purges {
                    st.purged_here.remove(*id);
                }
            }
            self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
                queue
                    .into_iter()
                    .filter(|p| !sent_purges.contains(p.purge.id.as_str()))
                    .collect()
            })
            .await?;
            self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
                list.into_iter()
                    .filter(|b| !sent_purges.contains(b.id.as_str()))
                    .collect()
            })
            .await?;
            let refused: BTreeSet<&str> = res
                .refused
                .iter()
                .flatten()
                .map(String::as_str)
                .collect_set();
            // First: once the lists aren't queued any more, these purges go out.
            self.stay_where_it_was(|id| spaces.iter().any(|s| s == id) && refused.contains(id))
                .await?;
            self.update_queue::<String>(meta::SPACE_DELETES, |queue| {
                queue
                    .into_iter()
                    .filter(|id| !spaces.contains(id))
                    .collect()
            })
            .await?;
            let logged: Vec<Purge> = purges
                .iter()
                .filter(|p| {
                    sent_purges.contains(p.id.as_str()) && !refused.contains(p.space_id.as_str())
                })
                // One that wasn't there (an undone tick's copy, or a move's that was taken back
                // before it was sent): another device may still make it, and a restored server
                // isn't to lose that.
                .filter(|p| !undone.contains(&p.id) || res.purged.iter().any(|r| r.id == p.id))
                .cloned()
                .collect();
            self.log_purges(&logged).await?;
            let deleted: Vec<String> = spaces
                .iter()
                .filter(|id| !refused.contains(id.as_str()))
                .cloned()
                .collect();
            self.log_space_deletes(&deleted).await?;
            self.drop_deleted(&res, &spaces).await?;
            if let Some(refused) = res.refused.as_deref().filter(|r| !r.is_empty()) {
                self.refetch(refused).await?;
            }
        }
    }

    /// `copiesNotPushed`: of these queued purges, the moves' whose copies aren't all on the
    /// server yet: a copy here at seq 0, or one moved on from here before it got there (its own
    /// purge waits for its copies). Or what one was joined into has changes that aren't: what it
    /// took over may be nowhere else once the original is gone. Or they went with a list whose
    /// deletion the server hasn't answered yet (`gone_with`).
    pub(crate) async fn copies_not_pushed(
        &self,
        queue: &[QueuedPurge],
    ) -> Result<BTreeSet<String>> {
        let by_id: IndexMap<&str, &QueuedPurge> =
            queue.iter().map(|p| (p.purge.id.as_str(), p)).collect();
        let deleting = self.queue::<String>(meta::SPACE_DELETES).await?;
        // (What was copied from there waits with them, see `unpushed`.)
        let mut known: BTreeMap<String, bool> = queue
            .iter()
            .filter(|p| p.waits_for(&deleting).is_some())
            .map(|p| (p.purge.id.clone(), true))
            .collect_map();
        let mut waiting: BTreeSet<String> = known.keys().cloned().collect_set();
        for p in queue {
            let Some(copies) = &p.copies else {
                continue;
            };
            for c in copies {
                let mut seen = BTreeSet::from([p.purge.id.clone()]);
                if self.unpushed(&by_id, &mut known, c, &mut seen).await? {
                    waiting.insert(p.purge.id.clone());
                    break;
                }
            }
            for c in &p.joined {
                let mut seen = BTreeSet::from([p.purge.id.clone()]);
                if self.storage.get(c).await?.is_some_and(|r| r.dirty)
                    || self.unpushed(&by_id, &mut known, c, &mut seen).await?
                {
                    waiting.insert(p.purge.id.clone());
                    break;
                }
            }
        }
        Ok(waiting)
    }

    /// `copiesNotPushed`'s `unpushed`: whether this copy, or what it was moved on to, isn't on
    /// the server yet.
    async fn unpushed(
        &self,
        by_id: &IndexMap<&str, &QueuedPurge>,
        known: &mut BTreeMap<String, bool>,
        id: &str,
        seen: &mut BTreeSet<String>,
    ) -> Result<bool> {
        if let Some(result) = known.get(id) {
            return Ok(*result);
        }
        if !seen.insert(id.to_owned()) {
            return Ok(false);
        }
        let result = if let Some(r) = self.storage.get(id).await? {
            r.seq == 0
        } else {
            let mut result = false;
            for c in by_id
                .get(id)
                .and_then(|p| p.copies.as_ref())
                .into_iter()
                .flatten()
            {
                if Box::pin(self.unpushed(by_id, known, c, seen)).await? {
                    result = true;
                }
            }
            result
        };
        known.insert(id.to_owned(), result);
        Ok(result)
    }

    /// `unqueueDeletions`: drops queued purges and space deletions in the spaces `gone` picks.
    /// What was moved on from there: the move there waits for those copies in place of its own.
    pub(crate) async fn unqueue_deletions(&self, gone: impl Fn(&str) -> bool) -> Result<()> {
        self.stay_where_it_was(&gone).await?;
        let mut unsent: Vec<String> = Vec::new();
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            let (dropped, mut left): (Vec<_>, Vec<_>) =
                queue.into_iter().partition(|p| gone(&p.purge.space_id));
            unsent = dropped.iter().map(|p| p.purge.id.clone()).collect();
            let moved_on: BTreeMap<String, Vec<String>> = dropped
                .into_iter()
                .filter_map(|p| Some((p.purge.id, p.copies?)))
                .collect_map();
            // (All purges of one move name the same copies.)
            let mut done: BTreeMap<Vec<String>, Vec<String>> = BTreeMap::new();
            for copies in left.iter_mut().filter_map(|p| p.copies.as_mut()) {
                if !copies.iter().any(|c| moved_on.contains_key(c)) {
                    continue;
                }
                if !done.contains_key(copies) {
                    let mut seen: BTreeSet<&String> = BTreeSet::new();
                    let mut now: Vec<String> = Vec::new();
                    let mut next: Vec<&String> = copies.iter().rev().collect();
                    while let Some(c) = next.pop() {
                        if !seen.insert(c) {
                            continue;
                        }
                        match moved_on.get(c) {
                            Some(on) => next.extend(on.iter().rev()),
                            None => now.push(c.clone()),
                        }
                    }
                    done.insert(copies.clone(), now);
                }
                if let Some(now) = done.get(copies) {
                    copies.clone_from(now);
                }
            }
            left
        })
        .await?;
        // They were never sent, so the others still have these: should the user be let into the
        // list again, they come back with it, rather than staying hidden on this device alone.
        {
            let mut st = self.st();
            for id in &unsent {
                st.purged_here.remove(id);
            }
        }
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
            list.into_iter().filter(|b| !gone(&b.space_id)).collect()
        })
        .await?;
        self.update_queue::<String>(meta::SPACE_DELETES, |queue| {
            queue.into_iter().filter(|id| !gone(id)).collect()
        })
        .await
    }

    /// `refetch`: the server refused this device's purges or deletion in these spaces (it may
    /// not write or delete them): they're gone here but not there, so pull those spaces again
    /// from the start, within this sync.
    pub(crate) async fn refetch(&self, space_ids: &[String]) -> Result<()> {
        self.pull_from_the_start(space_ids).await?;
        self.st().again = true;
        Ok(())
    }

    /// Has the next pull bring all of these spaces, as far as the user is in them. Their cursors are
    /// kept at 0 rather than removed, so that it still drops those the user isn't in.
    async fn pull_from_the_start(&self, space_ids: &[String]) -> Result<()> {
        let mut cursors = self.cursors().await?;
        let mut changed = false;
        for id in space_ids {
            if let Some(cursor) = cursors.get_mut(id).filter(|c| **c != 0) {
                *cursor = Value::from(0);
                changed = true;
            }
        }
        if changed {
            self.storage
                .set_meta(meta::CURSORS, &serde_json::to_string(&cursors)?)
                .await?;
        }
        Ok(())
    }

    /// Takes the tasks out of what a push's answer says was purged: they stay until the pull after
    /// it ([`Self::drop_pushed_away`]). Most were moved to another list by another device, and only
    /// a pull brings where they are now: dropped before it, what the user does to one in between
    /// had no task to go to (wfgdxuBA). In the log at once: a server that goes back in time before
    /// that pull has them again, and another tab may be the one to hear of it.
    pub(crate) async fn keep_until_pulled(&self, res: &mut PushResponse) -> Result<()> {
        let mut away = Vec::new();
        for p in std::mem::take(&mut res.purged) {
            let task = self.storage.get(&p.id).await?.filter(|r| {
                r.space_id == p.space_id
                    && !res.deleted_spaces.contains(&p.space_id)
                    && r.payload.as_ref().is_some_and(|p| type_of(p) == "item")
            });
            if let Some(r) = task {
                away.push(Purge {
                    space_id: p.space_id.clone(),
                    id: p.id.clone(),
                    base_seq: None,
                });
                let mut st = self.st();
                st.pushed_away.push((p, r.seq));
                st.again = true;
            } else {
                res.purged.push(p);
            }
        }
        self.log_purges(&away).await
    }

    /// Drops the tasks a push found deleted for good ([`Self::keep_until_pulled`]), after a whole
    /// pull: where they were moved to is here now, and what was changed in them goes there. Not
    /// one the pull brought again.
    ///
    /// Without a pull before restoring a backup, which makes them look new here and is to bring
    /// them back. (`restart` drops them itself.)
    pub(crate) async fn drop_pushed_away(&self) -> Result<()> {
        // (One a failure leaves here is pushed again, and found gone again.)
        let away = std::mem::take(&mut self.st().pushed_away);
        let mut gone: Vec<PurgedRecord> = Vec::new();
        for (p, seq) in away {
            let there = self.storage.get(&p.id).await?;
            if there.is_some_and(|r| r.seq == seq) {
                gone.push(p);
            }
        }
        self.drop_purged(&gone).await?;
        Ok(())
    }

    /// `dropDeleted`: drops the spaces a push says were deleted. `asked`: the deletions this push
    /// sent; any other was deleted elsewhere (records pushed into it), on the server's word: what
    /// was changed in it here is kept (see `drop_space`), and its key and owner records stay
    /// while the last pull still listed it (purged, they'd be gone on every device of the
    /// user's).
    pub(crate) async fn drop_deleted(&self, res: &PushResponse, asked: &[String]) -> Result<()> {
        let had = self.drop_purged(&res.purged).await?;
        self.log_purges(&had).await?;
        let spaces = self.spaces().await?;
        let listed: Vec<&String> = spaces.iter().map(|s| &s.id).collect();
        let elsewhere: Vec<String> = res
            .deleted_spaces
            .iter()
            .filter(|id| !asked.contains(id))
            .cloned()
            .collect();
        if !res.deleted_spaces.is_empty() {
            // Else written into the dropped list (see `pull`).
            self.history_written().await?;
        }
        self.bring_back_restored(&elsewhere, &spaces, &res.purged)
            .await?;
        for id in &res.deleted_spaces {
            let own = asked.contains(id);
            self.drop_space(id, !own).await?;
            // Queued here; push_deletions sends them next.
            if own || !listed.contains(&id) {
                self.purge_keys(id).await?;
            } else {
                self.shell.warn(&format!(
                    "space {id} said deleted while still listed: its keys stay"
                ));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::engine::parse_key_id;
    use serde_json::json;

    /// Those stay as drafts of their own when the same record is kept again: anything else would
    /// come up as a draft of something the user never touched.
    #[test]
    fn only_what_the_user_changed_is_a_draft_of_its_own() {
        let payload = |title: &str, t: &str| {
            let v = json!({ "type": "item", "schema": 4, "t": t,
                "fields": { "title": title }, "ts": {} });
            v.as_object().cloned().unwrap()
        };
        let synced = payload("synced", "0000000010000aaaa");
        let kept = Rescued {
            id: "r".into(),
            space_id: "s".into(),
            key_id: "s:1".into(),
            payload: payload("typed here", "0000000020000aaaa"),
            synced: Some(merge_base(&synced).unwrap()),
            at: 0.0,
            context: None,
            partial: None,
            local: None,
            copies: None,
            restored: None,
        };
        let is = |change: &dyn Fn(&mut Rescued)| {
            let mut k = kept.clone();
            change(&mut k);
            changed_here(&k)
        };
        assert!(is(&|_| {}));
        assert!(is(&|k| k.synced = None), "never synced");
        assert!(!is(&|k| k.payload = synced.clone()), "as it was synced");
        assert!(!is(&|k| k.partial = Some(true)), "others' changes");
        assert!(!is(&|k| k.context = Some(true)), "a comment's task");
    }

    #[test]
    fn a_whole_task_and_others_changes_to_it_are_kept_beside_each_other() {
        let kept = |context: bool, partial: bool, local: bool| Rescued {
            id: "r".into(),
            space_id: "s".into(),
            key_id: "s:1".into(),
            payload: Obj::new(),
            synced: None,
            at: 0.0,
            context: context.then_some(true),
            partial: partial.then_some(true),
            local: local.then_some(true),
            copies: None,
            restored: None,
        };
        let draft = kept(false, false, false);
        let context = kept(true, false, false);
        let others = kept(false, true, false);
        let typed = kept(false, true, true);
        for whole in [&draft, &context] {
            assert!(!replaces(whole, &others) && !replaces(&others, whole));
        }
        for k in [&draft, &context, &others, &typed] {
            assert!(replaces(k, k));
        }
        // The whole task with changes made here has all the comment needs.
        assert!(replaces(&draft, &context));
        for k in [&draft, &context, &others] {
            assert!(!replaces(&typed, k) && !replaces(k, &typed));
        }
        let another = Rescued {
            id: "r2".into(),
            ..context.clone()
        };
        assert!(!replaces(&another, &context));
    }

    /// A kept task: its fields changed here, and the synced version's.
    fn kept_task(fields: &Value, synced: &Value, t: &str) -> Rescued {
        let was = serde_json::json!({ "type": "item", "t": "1", "fields": synced });
        let mut payload = was.clone();
        for (name, value) in fields.as_object().unwrap() {
            payload["fields"][name] = value.clone();
            payload["ts"][name] = serde_json::json!(t);
        }
        Rescued {
            id: "r".into(),
            space_id: "s".into(),
            key_id: "s:1".into(),
            payload: payload.as_object().cloned().unwrap(),
            synced: merge_base(was.as_object().unwrap()).ok(),
            at: 0.0,
            context: None,
            partial: None,
            local: None,
            copies: None,
            restored: None,
        }
    }

    /// What [`with_before`] makes of both, `None` where both stay.
    fn joined(now: &Rescued, was: &Rescued) -> Option<Rescued> {
        let mut now = now.clone();
        with_before(&mut now, was).then_some(now)
    }

    #[test]
    fn what_was_kept_before_stays_in_what_is_kept_now() {
        use serde_json::json;
        let synced = json!({"title": "a", "body": "x", "checklist": {}, "order": "a0"});
        let both = |was: Value, now: Value| {
            let (was, now) = (kept_task(&was, &synced, "2"), kept_task(&now, &synced, "3"));
            joined(&now, &was).map(|k| fields_of(&k.payload).clone())
        };
        let line = |id: &str| json!({ id: { "t": "2", "fields": { "text": id } } });
        // Each has something of its own.
        let all = both(json!({"title": "b"}), json!({"body": "x\ny"})).unwrap();
        assert_eq!((&all["title"], &all["body"]), (&json!("b"), &json!("x\ny")));
        let all = both(json!({"body": "x\ny"}), json!({"body": "z\nx"})).unwrap();
        assert_eq!(all["body"], "z\nx\ny");
        let all = both(
            json!({"checklist": line("l")}),
            json!({"checklist": line("m")}),
        )
        .unwrap();
        assert_eq!(all["checklist"].as_object().unwrap().len(), 2);
        // The later one has it all, or only the place differs.
        let all = both(json!({"body": "x\ny"}), json!({"body": "x\ny\nz"})).unwrap();
        assert_eq!(all["body"], "x\ny\nz");
        assert!(both(json!({"order": "a1"}), json!({"order": "a2"})).is_some());
        let new = |body: &str| Rescued {
            synced: None,
            ..kept_task(&json!({ "body": body }), &synced, "2")
        };
        // One the server never had, typed on.
        let all = joined(&new("y\nz"), &new("y")).unwrap();
        assert_eq!(fields_of(&all.payload)["body"], "y\nz");
        // One would lose something: part of a word isn't the word.
        assert_eq!(both(json!({"title": "b"}), json!({"title": "bc"})), None);
        assert_eq!(both(json!({"due": "1"}), json!({"due": "2"})), None);
        assert_eq!(both(json!({"deletedAt": "1"}), json!({"title": "b"})), None);
    }

    #[test]
    fn a_line_changed_in_one_isn_t_hidden_by_its_deletion_in_the_other() {
        use serde_json::json;
        let line = |text: &str, at: Value, t: &str| {
            let fields = json!({ "text": text, "done": false, "deletedAt": at });
            json!({ "checklist": { "l": { "t": "1", "ts": { "text": t, "deletedAt": t },
                "fields": fields } } })
        };
        let synced = json!({ "checklist": { "l": { "t": "1",
            "fields": { "text": "l", "done": false, "deletedAt": null } } } });
        let (deleted, same) = (line("l", json!("x"), "2"), synced.clone());
        let changed = line("l, and more", Value::Null, "3");
        let both = |now: &Value, was: &Value| {
            let mut now = now.clone();
            now["title"] = json!("b");
            let mut was = was.clone();
            was["body"] = json!("y");
            joined(
                &kept_task(&now, &synced, "3"),
                &kept_task(&was, &synced, "2"),
            )
        };
        assert_eq!(both(&changed, &deleted), None);
        assert_eq!(both(&deleted, &changed), None);
        for all in [both(&deleted, &same), both(&same, &deleted)] {
            let all = fields_of(&all.unwrap().payload).clone();
            assert_eq!(all["checklist"]["l"]["fields"]["deletedAt"], "x");
            assert_eq!((&all["title"], &all["body"]), (&json!("b"), &json!("y")));
        }
    }

    #[test]
    fn others_changes_or_ones_to_another_version_never_go_into_a_kept_task() {
        use serde_json::json;
        let synced = json!({"title": "a"});
        let was = kept_task(&json!({"body": "x"}), &synced, "2");
        let now = kept_task(&json!({"title": "b"}), &synced, "3");
        assert!(joined(&now, &was).is_some());
        let others = Rescued {
            partial: Some(true),
            ..now.clone()
        };
        assert_eq!(joined(&others, &was), None);
        let mut later = now.clone();
        later.synced.as_mut().unwrap()["t"] = json!("2");
        assert_eq!(joined(&later, &was), None);
        let restored = Rescued {
            restored: Some("1".into()),
            ..now
        };
        assert_eq!(joined(&restored, &was), None);
    }

    /// As the server's own version or as none at all (0) the purge would go through, and with it
    /// what others wrote that this device can't read yet.
    #[test]
    fn a_purge_of_what_cannot_be_read_yet_names_an_older_version() {
        for seq in 2..5 {
            assert!((1..seq).contains(&older_than(seq)));
        }
    }

    /// The known exception: nothing is older than the first record a space ever got.
    #[test]
    fn a_purge_of_a_space_s_first_record_has_no_older_version_to_name() {
        assert_eq!(older_than(1), 1);
    }

    #[test]
    fn logged_times_are_written_as_js_numbers() {
        let entry = Logged {
            entry: Purge {
                space_id: "s".into(),
                id: "r".into(),
                base_seq: Some(3),
            },
            at: 1_700_000_000_000.0,
        };
        let json = serde_json::to_string(&entry).unwrap();
        assert_eq!(
            json,
            r#"{"space_id":"s","id":"r","base_seq":3,"at":1700000000000}"#
        );
        assert_eq!(serde_json::from_str::<Logged<Purge>>(&json).unwrap(), entry);
    }

    #[test]
    fn key_ids_parse_as_the_ts_regex() {
        assert_eq!(parse_key_id("a:b:12"), Some(("a:b".into(), 12)));
        assert_eq!(parse_key_id("s:007"), Some(("s".into(), 7)));
        assert_eq!(parse_key_id(":1"), None);
        assert_eq!(parse_key_id("s:"), None);
        assert_eq!(parse_key_id("s:1a"), None);
        // `.` matches no line terminator.
        assert_eq!(parse_key_id("a\nb:1"), None);
        assert_eq!(parse_key_id("a\u{2028}:1"), None);
    }
}
