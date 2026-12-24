//! Moving a profile on this device only (local mode) into an account, and back: the native
//! apps' Start syncing (`sync.start`) and the question after logging in with a local profile's
//! tasks on the device (`sync.local-tasks-choice`). The web's `LocalMode` (`local-mode.svelte.ts`,
//! `move.ts`) on the kernel's backup ([`SyncEngine::backup_records`],
//! [`SyncEngine::restore_backup`]).
//!
//! The profile's data leaves the store as a *bundle* (JSON): every record encrypted as a backup
//! holds it (under the profile's master key), the spaces, and the master key sealed for this
//! device as [`bind_local`] seals it (with the key that opens it: the same protection the store
//! gave it). The shell keeps the bundle (sealed with its own key) until the move is over: the
//! store then holds the account alone, never the account bound over the profile's key.
//!
//! [`Event::PackLocal`] makes it, [`Event::LeaveLocal`] clears the store once the shell kept it
//! (only for a bundle that holds this store's data), [`Event::RestoreLocal`] makes the profile
//! again in an empty store (Keep using this device only, or a Start syncing given up), and
//! [`Event::AddLocal`] brings the records into the open engine: the account's (`join`: next to
//! its own data, its Inbox and Personal area joined) or the profile's own again.
//!
//! Nothing may be lost on the way (a1jkqT0O's review):
//! - the bundle names each record's version (`rev`, `seq`) as packed, and [`Event::LeaveLocal`]
//!   clears the store only while no call runs on the engine and every record is as packed: an
//!   edit made after the pack fails it (`changed`), and so does a call still running (`busy`);
//! - a profile whose records aren't all in the bundle (`incomplete`), or with attachments, whose
//!   files the bundle can't carry (`files`), isn't packed;
//! - [`Event::RestoreLocal`] in a store still bound to the profile (a move cut short before or
//!   after the clear) keeps it as it is;
//! - [`Event::AddLocal`] says what it left out (`skipped`: then it isn't `synced`, and the shell
//!   keeps the bundle), and gives the lists' ids in the account (`moved`), which the shell keeps
//!   with the bundle and gives back, so an Add again after the store was cleared (a forced
//!   log-out) merges into the same lists instead of making them again.
//!
//! The bundle holds the records only: what the store keeps for this device alone that isn't a
//! record (comments written but not sent, `screens::comment_drafts`) is cleared with the store
//! and doesn't come with the profile (the shell asks before it packs).
//!
//! [`Event::PackLocal`]: super::Event::PackLocal
//! [`Event::LeaveLocal`]: super::Event::LeaveLocal
//! [`Event::RestoreLocal`]: super::Event::RestoreLocal
//! [`Event::AddLocal`]: super::Event::AddLocal
//! [`SyncEngine::backup_records`]: ensydo_kernel::sync::engine::SyncEngine::backup_records
//! [`SyncEngine::restore_backup`]: ensydo_kernel::sync::engine::SyncEngine::restore_backup

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::account::{Meta, bind_local, is_bound, unlock_on_device};
use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::js::truthy;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::{
    BackupInfo, BackupRecord, BackupSpace, EngineError, RestoreOptions, meta, unsynced_changes,
};
use ensydo_kernel::sync::storage::{LocalRecord, StorageAdapter};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use super::api::Failure;
use super::{Ctx, Outcome, Sensitive, keep_master_key, open_engine};

/// The bundle's format.
const VERSION: u64 = 1;

/// What a local profile holds that the user made, as the question shows it (the web's
/// `LocalCounts`).
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCounts {
    /// Tasks and notes not in the trash, the Inbox's too.
    pub tasks: u64,
    /// The names of its lists (not the Inbox, areas or deleted ones), by order.
    pub lists: Vec<String>,
    /// Routines not deleted.
    pub habits: u64,
    /// Anything else the user made (tasks in the trash, comments, templates, saved filters,
    /// calendars, routine categories): not shown, but the profile isn't empty.
    pub other: u64,
}

impl LocalCounts {
    /// Nothing the user made at all (an Inbox, the Personal area, settings at most): the only
    /// case where the profile goes without asking (the web's `nothingMade`).
    #[must_use]
    pub fn nothing_made(&self) -> bool {
        self.tasks == 0 && self.lists.is_empty() && self.habits == 0 && self.other == 0
    }
}

/// The list names are content: `Debug` shows only how many there are.
impl std::fmt::Debug for LocalCounts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LocalCounts")
            .field("tasks", &self.tasks)
            .field("lists", &self.lists.len())
            .field("habits", &self.habits)
            .field("other", &self.other)
            .finish()
    }
}

/// The kinds of record counted in [`LocalCounts::other`].
const MADE: [&str; 6] = [
    "item",
    "comment",
    "template",
    "filter",
    "calendar",
    "habitCategory",
];

/// The web's `localCounts`, over the store's records.
fn counts(records: &[LocalRecord]) -> LocalCounts {
    let mut c = LocalCounts::default();
    let mut lists: Vec<(String, String)> = Vec::new();
    for r in records {
        let Some(p) = &r.payload else { continue };
        let kind = p.get("type").and_then(Value::as_str).unwrap_or("");
        let fields = p.get("fields");
        let field = |k: &str| fields.and_then(|f| f.get(k));
        let deleted = truthy(field("deletedAt"));
        match kind {
            "item" if !deleted => c.tasks += 1,
            "habit" if deleted => c.other += 1,
            "habit" => c.habits += 1,
            "list" if r.id == r.space_id && !truthy(field("inbox")) => {
                // Areas only group lists, which count.
                if field("kind").and_then(Value::as_str) == Some("area") {
                    continue;
                }
                if deleted {
                    c.other += 1;
                } else {
                    let text = |k: &str| field(k).and_then(Value::as_str).unwrap_or("").to_owned();
                    lists.push((text("order"), text("name")));
                }
            }
            k if MADE.contains(&k) => c.other += 1,
            _ => {}
        }
    }
    lists.sort();
    c.lists = lists.into_iter().map(|(_, name)| name).collect();
    c
}

/// Attachments on a task or comment here that aren't removed: the bundle doesn't hold their sealed
/// files (a local profile's are kept beside the store, `"<id>.local"`, the only copy), so a profile
/// with any isn't packed (`files`). Uploading them into the account is still to come.
fn attached(records: &[LocalRecord]) -> bool {
    records.iter().any(|r| {
        let Some(p) = &r.payload else { return false };
        let kind = p.get("type").and_then(Value::as_str);
        if !matches!(kind, Some("item" | "comment")) {
            return false;
        }
        p.get("fields")
            .and_then(|f| f.get("attachments"))
            .and_then(Value::as_object)
            .is_some_and(|entries| {
                entries
                    .values()
                    .any(|e| e.is_object() && !truthy(e.get("deletedAt")))
            })
    })
}

/// Each record's version here: its id, `rev` (bumped by every local change) and `seq` (the server
/// version merged in), by id.
fn versions(records: &[LocalRecord]) -> Vec<(String, u64, u64)> {
    let mut v: Vec<(String, u64, u64)> = records
        .iter()
        .map(|r| (r.id.clone(), r.rev, r.seq))
        .collect();
    v.sort();
    v
}

/// A store of meta values in memory: where [`bind_local`] seals the key for the bundle, and
/// [`unlock_on_device`] opens it from there.
#[derive(Default)]
struct Held(RefCell<BTreeMap<String, String>>);

impl Meta for Held {
    async fn get_meta(&self, key: &str) -> Result<Option<String>, EngineError> {
        Ok(self.0.borrow().get(key).cloned())
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<(), EngineError> {
        self.0.borrow_mut().insert(key.to_owned(), value.to_owned());
        Ok(())
    }
}

/// A bundle as stored: the records' ciphertexts in base64.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bundle {
    v: u64,
    user_id: String,
    spaces: IndexMap<String, BackupSpace>,
    records: Vec<Packed>,
    /// The sealed master key and what opens it ([`bind_local`]'s two meta values).
    key: BTreeMap<String, String>,
    counts: LocalCounts,
    /// Every record's version as packed ([`versions`]): the store is cleared only while it's
    /// still so.
    versions: Vec<(String, u64, u64)>,
}

/// What [`Event::AddLocal`](super::Event::AddLocal) gives the shell to keep with the bundle, and
/// takes back: the lists' (and records') ids in the account `into`, by the profile's (the
/// kernel's `backupMoves` for the profile).
#[derive(Serialize, Deserialize)]
struct Moved {
    into: String,
    map: IndexMap<String, String>,
}

#[derive(Serialize, Deserialize)]
struct Packed {
    s: String,
    i: String,
    k: String,
    c: String,
}

impl Bundle {
    fn read(text: &Sensitive) -> Result<Self, Failure> {
        let bundle: Self =
            serde_json::from_str(text.expose()).map_err(|_| Failure::code("bad_bundle"))?;
        if bundle.v != VERSION {
            return Err(Failure::code("bad_bundle"));
        }
        Ok(bundle)
    }

    fn records(&self) -> Result<Vec<BackupRecord>, Failure> {
        self.records
            .iter()
            .map(|p| {
                Ok(BackupRecord {
                    space_id: p.s.clone(),
                    id: p.i.clone(),
                    key_id: p.k.clone(),
                    ciphertext: from_base64(&p.c).map_err(|_| Failure::code("bad_bundle"))?,
                })
            })
            .collect()
    }

    /// The profile's master key, opened with what the bundle holds.
    async fn master_key(&self, ctx: &mut Ctx) -> Result<Key, Failure> {
        let held = Held(RefCell::new(self.key.clone()));
        let opened = unlock_on_device(&mut ctx.rng, &held, &self.user_id)
            .await
            .map_err(|e| Failure::from_engine(&e))?
            .ok_or_else(|| Failure::code("bad_bundle"))?;
        let key: [u8; 32] = opened
            .as_slice()
            .try_into()
            .map_err(|_| Failure::code("bad_key"))?;
        Ok(Zeroizing::new(key))
    }
}

fn engine_failure(e: &EngineError) -> Failure {
    Failure::from_engine(e)
}

/// [`super::Event::PackLocal`]: the open profile's data as a bundle, and what it holds.
pub(super) async fn pack(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("not_open"))?;
    let key = ctx
        .master_key
        .borrow()
        .clone()
        .ok_or_else(|| Failure::code("locked"))?;
    let user_id = engine.personal_space().to_owned();
    let all = engine
        .storage
        .all()
        .await
        .map_err(|e| engine_failure(&e.into()))?;
    if attached(&all) {
        return Err(Failure::code("files"));
    }
    let packed = versions(&all);
    let backup = engine
        .backup_records()
        .await
        .map_err(|e| engine_failure(&e))?;
    // A record left out (no key for it here) would be lost with the store: none may be.
    if backup.skipped > 0 {
        return Err(Failure::code("incomplete"));
    }
    // Written to meanwhile: the records may be from before or after it (the shell packs again).
    let after = engine
        .storage
        .all()
        .await
        .map_err(|e| engine_failure(&e.into()))?;
    if versions(&after) != packed {
        return Err(Failure::code("changed"));
    }
    let spaces = engine
        .spaces()
        .await
        .map_err(|e| engine_failure(&e))?
        .into_iter()
        .map(|s| {
            (
                s.id,
                BackupSpace {
                    kind: s.kind,
                    role: s.role,
                },
            )
        })
        .collect();
    let held = Held::default();
    bind_local(&mut ctx.rng, &held, &user_id, key.as_slice())
        .await
        .map_err(|e| engine_failure(&e))?;
    let bundle = Bundle {
        v: VERSION,
        user_id,
        spaces,
        records: backup
            .records
            .into_iter()
            .map(|r| Packed {
                s: r.space_id,
                i: r.id,
                k: r.key_id,
                c: to_base64(&r.ciphertext),
            })
            .collect(),
        key: held.0.into_inner(),
        counts: counts(&all),
        versions: packed,
    };
    let counts = bundle.counts.clone();
    let user_id = bundle.user_id.clone();
    let text = serde_json::to_string(&bundle).map_err(|_| Failure::code("encode"))?;
    Ok(Outcome::LocalPacked {
        bundle: Sensitive(Zeroizing::new(text)),
        counts,
        user_id,
    })
}

/// [`super::Event::LeaveLocal`]: the store cleared, once `bundle` (as the shell kept it) holds
/// all of its data: the profile's key opens it, and every record here is as it was packed. The
/// engine stops first, so nothing writes between that check and the clear: a call still running
/// on it fails this (`busy`, the shell tries again), and so does a change since the pack
/// (`changed`), or a store that can't be cleared (`not_cleared`); each time the engine is back and
/// nothing changed.
pub(super) async fn leave(ctx: &mut Ctx, text: &Sensitive) -> Result<Outcome, Failure> {
    let bundle = Bundle::read(text)?;
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("not_open"))?;
    let here = ctx
        .master_key
        .borrow()
        .clone()
        .ok_or_else(|| Failure::code("locked"))?;
    let kept = bundle.master_key(ctx).await?;
    if kept.as_slice() != here.as_slice() || bundle.user_id != engine.personal_space() {
        return Err(Failure::code("not_this_profile"));
    }
    // No call reaches the engine from now on; one that holds it still runs.
    let stopped = ctx.engine.1.borrow_mut().take();
    let back = |ctx: &Ctx, stopped: Option<Rc<super::Engine>>| {
        *ctx.engine.1.borrow_mut() = stopped;
    };
    if Rc::strong_count(&engine) > 1 + usize::from(stopped.is_some()) {
        back(ctx, stopped);
        return Err(Failure::code("busy"));
    }
    let now = match engine.storage.all().await {
        Ok(all) => versions(&all),
        Err(e) => {
            back(ctx, stopped);
            return Err(engine_failure(&e.into()));
        }
    };
    if now != bundle.versions {
        back(ctx, stopped);
        return Err(Failure::code("changed"));
    }
    // One transaction: a store that can't be cleared holds the whole profile still, so it goes
    // on as it was (its engine and key too).
    if ctx.meta.0.clear().await.is_err() {
        back(ctx, stopped);
        return Err(Failure::code("not_cleared"));
    }
    *ctx.master_key.borrow_mut() = None;
    *ctx.pending.borrow_mut() = None;
    Ok(Outcome::SignedOut)
}

/// [`super::Event::RestoreLocal`]: the profile again, its key kept on this device, in a store
/// that holds no other: one that's bound already is never written over (one bound to this very
/// profile is kept as it is). Its attachments are kept on this device again.
pub(super) async fn restore(ctx: &mut Ctx, text: &Sensitive) -> Result<Outcome, Failure> {
    let bundle = Bundle::read(text)?;
    let key = bundle.master_key(ctx).await?;
    if is_bound(&ctx.meta).await.map_err(|e| engine_failure(&e))? {
        // Bound to the profile still (a move cut short, before the clear or after this restore):
        // kept as it is. Anything else is never written over.
        let here = unlock_on_device(&mut ctx.rng, &ctx.meta, &bundle.user_id)
            .await
            .map_err(|e| engine_failure(&e))?;
        if here.is_none_or(|h| h.as_slice() != key.as_slice()) {
            return Err(Failure::code("bound"));
        }
        keep_master_key(ctx, key.as_slice())?;
        ctx.api.keep_files_here();
        return Ok(Outcome::LocalRestored {
            user_id: bundle.user_id,
        });
    }
    bind_local(&mut ctx.rng, &ctx.meta, &bundle.user_id, key.as_slice())
        .await
        .map_err(|e| engine_failure(&e))?;
    keep_master_key(ctx, key.as_slice())?;
    ctx.api.keep_files_here();
    Ok(Outcome::LocalRestored {
        user_id: bundle.user_id,
    })
}

/// [`super::Event::AddLocal`]: the bundle's records into the open engine. Into an account
/// (another user), only once all of it is here (a first sync that didn't get through syncs
/// first; offline it fails and nothing changes), then synced: `synced` says whether the server
/// has all of it and nothing was left out (the shell keeps the bundle until then, and adds it
/// again: a restore again changes nothing). `moved` (from an earlier Add into this account, kept
/// by the shell) gives the ids the lists got then, for a store that no longer knows them. An
/// account not all here fails it: `unreachable` (offline), or `not_pulled` (a sync got through).
pub(super) async fn add(
    ctx: &mut Ctx,
    text: &Sensitive,
    join: bool,
    moved: Option<&str>,
) -> Result<Outcome, Failure> {
    let bundle = Bundle::read(text)?;
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("not_open"))?;
    let moving = bundle.user_id != engine.personal_space();
    if moving && !engine.pulled_all().await.map_err(|e| engine_failure(&e))? {
        // A failed sync says why in the status; here only whether the account is all here:
        // `unreachable` when the sync didn't get through (the shell tries again once it does),
        // `not_pulled` when it did and the account still isn't all here (the shell asks: a sync
        // more changes nothing it can wait for).
        let synced = engine.sync().await.is_ok();
        if !engine.pulled_all().await.map_err(|e| engine_failure(&e))? {
            return Err(Failure::code(if synced {
                "not_pulled"
            } else {
                "unreachable"
            }));
        }
    }
    if moving && let Some(moved) = moved {
        remember_moves(&engine, &bundle.user_id, moved).await?;
    }
    let key = bundle.master_key(ctx).await?;
    let records = bundle.records()?;
    let info = BackupInfo {
        user_id: bundle.user_id.clone(),
        spaces: bundle.spaces.clone(),
    };
    let opts = RestoreOptions {
        master_key: Some(key),
        join: moving && join,
    };
    let before: BTreeMap<String, u64> = if moving {
        let all = engine.storage.all().await;
        let all = all.map_err(|e| engine_failure(&e.into()))?;
        all.into_iter().map(|r| (r.id, r.rev)).collect()
    } else {
        BTreeMap::new()
    };
    let done = engine
        .restore_backup(&records, &info, &opts)
        .await
        .map_err(|e| engine_failure(&e))?;
    let skipped = u64::try_from(done.skipped).unwrap_or(u64::MAX);
    if !moving {
        return Ok(Outcome::LocalAdded {
            synced: skipped == 0,
            skipped,
            moved: None,
        });
    }
    let moved = moves_of(&engine, &bundle.user_id).await?;
    let wrote = keep_wrote(&engine, &bundle.user_id, &before).await?;
    let pushed = engine.sync().await.is_ok();
    let left = unsynced_changes(&ctx.meta.0)
        .await
        .map_err(|e| engine_failure(&e))?;
    let skipped = skipped.saturating_add(gone(&engine, &wrote).await?);
    Ok(Outcome::LocalAdded {
        synced: pushed && left == 0 && skipped == 0,
        skipped,
        moved,
    })
}

/// The meta key of the ids an Add of the profile `from` wrote here ([`keep_wrote`]).
fn wrote_key(from: &str) -> String {
    format!("localMoveWrote:{from}")
}

/// The ids an Add of the profile `from` wrote here, kept until the store is cleared; `None`
/// without one.
async fn read_wrote(engine: &super::Engine, from: &str) -> Result<Option<Vec<String>>, Failure> {
    let saved = engine.storage.get_meta(&wrote_key(from)).await;
    saved
        .map_err(|e| engine_failure(&e.into()))?
        .map(|text| serde_json::from_str(&text).map_err(|_| Failure::code("bad_moves")))
        .transpose()
}

/// Keeps which records the Add of the profile `from` wrote: those not as `before` it (each id's
/// `rev`) or not on the server yet, with those of an earlier Add. Only once they're all in the
/// account ([`gone`]) may the shell drop the bundle.
async fn keep_wrote(
    engine: &super::Engine,
    from: &str,
    before: &BTreeMap<String, u64>,
) -> Result<Vec<String>, Failure> {
    let mut ids: BTreeSet<String> = read_wrote(engine, from)
        .await?
        .unwrap_or_default()
        .into_iter()
        .collect();
    let all = engine.storage.all().await;
    ids.extend(
        all.map_err(|e| engine_failure(&e.into()))?
            .into_iter()
            .filter(|r| r.dirty || before.get(&r.id) != Some(&r.rev))
            .map(|r| r.id),
    );
    let ids: Vec<String> = ids.into_iter().collect();
    let text = serde_json::to_string(&ids).map_err(|_| Failure::code("encode"))?;
    engine
        .storage
        .set_meta(&wrote_key(from), &text)
        .await
        .map_err(|e| engine_failure(&e.into()))?;
    Ok(ids)
}

/// How many of the records `ids` aren't in the account after all: no longer here (the server says
/// they were deleted for good), or said to be pushed without a version of the server's. One still
/// waiting to be pushed isn't one of them ([`unsynced_changes`] counts it).
async fn gone(engine: &super::Engine, ids: &[String]) -> Result<u64, Failure> {
    let here = engine.storage.get_many(ids).await;
    let here = here.map_err(|e| engine_failure(&e.into()))?;
    let there = here
        .iter()
        .flatten()
        .filter(|r| r.dirty || r.seq > 0)
        .count();
    Ok(u64::try_from(ids.len().saturating_sub(there)).unwrap_or(u64::MAX))
}

type Moves = IndexMap<String, IndexMap<String, String>>;

async fn read_moves(engine: &super::Engine) -> Result<Moves, Failure> {
    match engine
        .storage
        .get_meta(meta::MOVES)
        .await
        .map_err(|e| engine_failure(&e.into()))?
    {
        Some(saved) => serde_json::from_str(&saved).map_err(|_| Failure::code("bad_moves")),
        None => Ok(Moves::new()),
    }
}

/// An earlier Add's ids (`moved`) for the profile `from`, into a store of the same account that
/// has none for it (cleared since); one that has its own keeps them.
async fn remember_moves(engine: &super::Engine, from: &str, moved: &str) -> Result<(), Failure> {
    let Ok(moved) = serde_json::from_str::<Moved>(moved) else {
        return Ok(());
    };
    if moved.into != engine.personal_space() || moved.map.is_empty() {
        return Ok(());
    }
    let mut moves = read_moves(engine).await?;
    if moves.contains_key(from) {
        return Ok(());
    }
    moves.insert(from.to_owned(), moved.map);
    let text = serde_json::to_string(&moves).map_err(|_| Failure::code("encode"))?;
    engine
        .storage
        .set_meta(meta::MOVES, &text)
        .await
        .map_err(|e| engine_failure(&e.into()))
}

/// The ids the profile `from`'s lists and records have in this account, for the shell to keep.
async fn moves_of(engine: &super::Engine, from: &str) -> Result<Option<String>, Failure> {
    let Some(map) = read_moves(engine).await?.shift_remove(from) else {
        return Ok(None);
    };
    let moved = Moved {
        into: engine.personal_space().to_owned(),
        map,
    };
    serde_json::to_string(&moved)
        .map(Some)
        .map_err(|_| Failure::code("encode"))
}

/// [`super::Event::CheckLocal`]: whether the account has everything an earlier Add wrote (a sync,
/// then nothing left to push), without adding the bundle again: `synced` as
/// [`super::Event::AddLocal`] says it. Only a store that holds the Add of profile `from` (its
/// records' ids, [`keep_wrote`]) answers: one cleared since (a forced log-out) may have lost
/// what wasn't pushed, so it's `not_here`, and the shell adds the bundle again.
pub(super) async fn check(ctx: &mut Ctx, from: &str) -> Result<Outcome, Failure> {
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("not_open"))?;
    let wrote = read_wrote(&engine, from).await?;
    let Some(wrote) = wrote.filter(|w| !w.is_empty()) else {
        return Err(Failure::code("not_here"));
    };
    let pushed = engine.sync().await.is_ok();
    let left = unsynced_changes(&ctx.meta.0)
        .await
        .map_err(|e| engine_failure(&e))?;
    let skipped = gone(&engine, &wrote).await?;
    Ok(Outcome::LocalAdded {
        synced: pushed && left == 0 && skipped == 0,
        skipped,
        moved: None,
    })
}
