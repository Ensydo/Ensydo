//! Encrypted backups (the web's `backup.ts` and local mode's `restoreLocal`/`restoreInto`,
//! docs/architecture.md, "Backups"): what goes into one and what comes out of one, while the zip
//! container is the shell's (`ensydo_kernel::backup`: it streams the entries, stored, through the
//! platform's zip library). The core writes the entries' bytes into the shell's files
//! ([`TransferOp::Append`]) and reads a backup's back from them ([`TransferOp::Read`]); every
//! check on what a backup holds is the kernel's ([`parse_manifest`], [`parse_records`], the
//! entries' caps).
//!
//! A local profile has no server to keep its recovery slot: it's kept on this device once the
//! user has seen its key ([`LOCAL_RECOVERY`]), made with [`super::Event::LocalRecoveryKey`] and
//! saved as an account's is ([`super::Event::SaveRecoveryKey`]).

use std::collections::BTreeSet;

use ensydo_kernel::account::{AccountApi as _, Meta as _, bind_local, is_bound};
use ensydo_kernel::backup::{
    BackupSpace as ManifestSpace, MAX_MANIFEST_BYTES, MAX_RECORDS_BYTES, encode_records,
    manifest_json, parse_manifest, parse_records,
};
use ensydo_kernel::keys::{
    KeyError, generate_recovery_key, unwrap_recovery_slot, wrap_with_recovery_key,
};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::engine::{BackupInfo, BackupRecord, BackupSpace, RestoreOptions};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_types::keys::RecoverySlot;
use indexmap::IndexMap;
use serde_json::Value;

use super::api::Failure;
use super::recovery::{NewRecovery, is_master_key};
use super::{Ctx, Outcome, Password, Sensitive, keep_master_key, key_failure, open_engine};
use crate::boundary::{Answer, Bytes, Effect, TransferOp};
use crate::features::sync::Engine;
use crate::features::sync::host::Expects;

/// The device meta key of a local profile's recovery slot, once its key was shown and typed in
/// again (the web's `LocalKeys.recovery` with `recoveryKnown`). None before: its backups can't
/// be made, as nobody could open them.
pub(super) const LOCAL_RECOVERY: &str = "localRecovery";

/// How much is appended or read at a time.
const CHUNK: usize = 1024 * 1024;

/// A local profile's recovery slot, if its key is known.
pub(super) async fn local_recovery(ctx: &Ctx) -> Result<Option<RecoverySlot>, Failure> {
    let saved = ctx
        .meta
        .get_meta(LOCAL_RECOVERY)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    match saved.filter(|s| !s.is_empty()) {
        Some(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|_| Failure::code("failed")),
        None => Ok(None),
    }
}

/// Keeps a local profile's recovery slot (its key was typed in again).
pub(super) async fn keep_local_recovery(ctx: &Ctx, slot: &RecoverySlot) -> Result<(), Failure> {
    let json = serde_json::to_string(slot).map_err(|_| Failure::code("failed"))?;
    ctx.meta
        .set_meta(LOCAL_RECOVERY, &json)
        .await
        .map_err(|e| Failure::from_engine(&e))
}

/// [`super::Event::LocalRecoveryKey`]: a new recovery key for this local profile (turning on
/// backups, or replacing the one shown before: `newLocalRecoveryKey`), kept until it's typed in
/// again ([`super::Event::SaveRecoveryKey`]); until then the old one stays.
pub(super) async fn local_recovery_key(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    is_master_key(ctx, &[])?;
    let recovery_key = generate_recovery_key(&mut ctx.rng).map_err(|e| key_failure(&e))?;
    let slot = {
        let master = ctx.master_key.borrow();
        let master = master.as_ref().ok_or_else(|| Failure::code("locked"))?;
        wrap_with_recovery_key(&mut ctx.rng, master.as_slice(), &recovery_key)
            .map_err(|e| key_failure(&e))?
    };
    *ctx.recovery.borrow_mut() = Some(NewRecovery {
        checked: None,
        slot,
    });
    Ok(Outcome::RecoveryKey {
        recovery_key: Sensitive::from(recovery_key),
    })
}

/// [`super::Event::BackupState`]: whether this local profile's recovery key is known.
pub(super) async fn backup_state(ctx: &Ctx) -> Result<Outcome, Failure> {
    Ok(Outcome::BackupState {
        recovery_known: local_recovery(ctx).await?.is_some(),
    })
}

/// [`super::Event::WriteBackup`]: the backup's manifest and records, into `manifest` and
/// `records` (replacing what they held), for the shell to zip in that order.
pub(super) async fn write_backup(
    ctx: &Ctx,
    local: bool,
    manifest: &str,
    records: &str,
) -> Result<Outcome, Failure> {
    is_master_key(ctx, &[])?;
    let failed = |e| Failure::from_engine(&e);
    let recovery = if local {
        local_recovery(ctx)
            .await?
            .ok_or_else(|| Failure::code("no_recovery_key"))?
    } else {
        ctx.api
            .get_keys()
            .await
            .map_err(failed)?
            .ok_or_else(|| Failure::code("no_keys"))?
            .blob
            .recovery
    };
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("locked"))?;
    let made = engine.backup_records().await.map_err(failed)?;
    let spaces: Vec<ManifestSpace> = engine
        .spaces()
        .await
        .map_err(failed)?
        .into_iter()
        .map(|s| ManifestSpace {
            id: s.id,
            kind: name_of(&s.kind),
            role: name_of(&s.role),
        })
        .collect();
    let created_at = iso_string(ctx.now).map_err(failed)?;
    let json = manifest_json(engine.personal_space(), &recovery, &spaces, &created_at)
        .map_err(|_| Failure::code("failed"))?;
    let list: Vec<ensydo_kernel::backup::BackupRecord> = made
        .records
        .iter()
        .map(|r| ensydo_kernel::backup::BackupRecord {
            space_id: r.space_id.clone(),
            id: r.id.clone(),
            key_id: r.key_id.clone(),
            ciphertext: r.ciphertext.clone(),
            sent: r.sent,
        })
        .collect();
    let packed = encode_records(&list).map_err(|_| Failure::code("failed"))?;
    drop(list);
    write_file(ctx, manifest, json.as_bytes()).await?;
    write_file(ctx, records, &packed).await?;
    Ok(Outcome::BackupWritten {
        records: made.records.len(),
        skipped: made.skipped,
    })
}

/// A space's kind or role as its JSON name (`personal`, `owner`, …).
fn name_of(v: &impl serde::Serialize) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// A backup's head as the kernel checked it.
struct Head {
    manifest: Value,
    records: Vec<ensydo_kernel::backup::BackupRecord>,
}

/// Reads and checks a backup's manifest and records from the shell's files: each capped, each
/// as the kernel parses it (`not_a_backup`, `backup_too_new`).
async fn read_head(ctx: &Ctx, manifest: &str, records: &str) -> Result<Head, Failure> {
    let format = |e: ensydo_kernel::backup::BackupError| {
        Failure::code(match e {
            ensydo_kernel::backup::BackupError::Format => "not_a_backup",
            ensydo_kernel::backup::BackupError::TooNew => "backup_too_new",
        })
    };
    let m = read_file(ctx, manifest, MAX_MANIFEST_BYTES).await?;
    let manifest = parse_manifest(&m).map_err(format)?;
    let r = read_file(ctx, records, MAX_RECORDS_BYTES).await?;
    let records = parse_records(&r).map_err(format)?;
    Ok(Head { manifest, records })
}

/// The backup's master key, opened with `recovery_key` (`openBackupKey`):
/// `wrong_recovery_key`, `malformed_recovery_key`.
fn backup_key(
    manifest: &Value,
    recovery_key: &Password,
) -> Result<zeroize::Zeroizing<Vec<u8>>, Failure> {
    let slot: RecoverySlot = manifest
        .get("recovery")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .ok_or_else(|| Failure::code("not_a_backup"))?;
    unwrap_recovery_slot(&slot, recovery_key.0.as_str()).map_err(|e| match e {
        KeyError::WrongRecoveryKey => Failure::code("wrong_recovery_key"),
        KeyError::MalformedRecoveryKey => Failure::code("malformed_recovery_key"),
        e => key_failure(&e),
    })
}

/// [`super::Event::OpenBackup`]: local mode's first start from a backup (`restoreLocal`): the
/// backup's master key, opened with the recovery key, becomes this new profile's, kept on this
/// device with a recovery slot of that same key (known: it just opened the backup). Refused
/// (`already_set_up`) on a device that has a profile; nothing is kept before every check passed.
pub(super) async fn open_backup(
    ctx: &mut Ctx,
    user_id: &str,
    manifest: &str,
    records: &str,
    recovery_key: &Password,
) -> Result<Outcome, Failure> {
    let failed = |e| Failure::from_engine(&e);
    if is_bound(&ctx.meta).await.map_err(failed)? {
        return Err(Failure::code("already_set_up"));
    }
    super::refuse_owned(ctx, user_id).await?;
    let head = read_head(ctx, manifest, records).await?;
    let master_key = backup_key(&head.manifest, recovery_key)?;
    let slot = wrap_with_recovery_key(&mut ctx.rng, master_key.as_slice(), &recovery_key.0)
        .map_err(|e| key_failure(&e))?;
    bind_local(&mut ctx.rng, &ctx.meta, user_id, master_key.as_slice())
        .await
        .map_err(failed)?;
    keep_local_recovery(ctx, &slot).await?;
    keep_master_key(ctx, master_key.as_slice())?;
    Ok(Outcome::BackupOpened)
}

/// [`super::Event::RestoreBackup`]: a backup's records merged into this profile's data
/// (`restoreInto`; after [`super::Event::OpenBackup`] the new profile's first data). Only a
/// backup of these keys: one whose recovery key opens another master key is `other_keys`.
/// `sync`: an account's, synced at once; a record new here that the server had deleted for good
/// comes back under a new ID (zrVb0iBW). One that can't (a list the user may only view by now)
/// is kept in Drafts: counted there, not as restored (fYlVvK8D). A sync that fails (offline)
/// leaves them for the next one, counted as restored.
pub(super) async fn restore_backup(
    ctx: &Ctx,
    manifest: &str,
    records: &str,
    recovery_key: &Password,
    sync: bool,
) -> Result<Outcome, Failure> {
    let failed = |e| Failure::from_engine(&e);
    is_master_key(ctx, &[])?;
    let head = read_head(ctx, manifest, records).await?;
    let master_key = backup_key(&head.manifest, recovery_key)?;
    if !is_master_key(ctx, &master_key)? {
        return Err(Failure::code("other_keys"));
    }
    drop(master_key);
    let engine = open_engine(ctx)
        .await
        .ok_or_else(|| Failure::code("locked"))?;
    let info = backup_info(&head.manifest)?;
    let list: Vec<BackupRecord> = head
        .records
        .into_iter()
        .map(|r| BackupRecord {
            space_id: r.space_id,
            id: r.id,
            key_id: r.key_id,
            ciphertext: r.ciphertext,
            sent: r.sent,
        })
        .collect();
    // The backup's records not here yet: those the sync may find deleted for good.
    let absent = if sync {
        missing(
            &engine,
            list.iter().map(|r| (r.id.clone(), r.space_id.clone())),
        )
        .await
        .map_err(failed)?
    } else {
        Vec::new()
    };
    let res = engine
        .restore_backup(&list, &info, &RestoreOptions::default())
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let (gone, in_drafts) = if sync {
        // The restore went through: a read that fails here only loses the count.
        let absent = absent.into_iter().map(|(id, space)| {
            let to = res.spaces.get(&space).cloned();
            (id, to.unwrap_or(space))
        });
        purged_ones(ctx, &engine, absent.collect())
            .await
            .unwrap_or_else(|e| {
                ctx.api
                    .warnings
                    .borrow_mut()
                    .push(format!("restore count: {}", Failure::from_engine(&e).code));
                (0, 0)
            })
    } else {
        (0, 0)
    };
    Ok(Outcome::Restored {
        restored: res.restored.saturating_sub(gone),
        in_drafts,
        unchanged: res.unchanged,
        skipped: res.skipped,
        spaces: res.spaces.into_iter().collect(),
        items: res.items.into_iter().collect(),
    })
}

/// Of `records` (their IDs and lists), those not stored here.
async fn missing(
    engine: &Engine,
    records: impl Iterator<Item = (String, String)>,
) -> Result<Vec<(String, String)>, ensydo_kernel::sync::engine::EngineError> {
    let records: Vec<_> = records.collect();
    let ids: Vec<String> = records.iter().map(|(id, _)| id.clone()).collect();
    let here = engine.storage.get_many(&ids).await?;
    Ok(records
        .into_iter()
        .zip(here)
        .filter_map(|(id, r)| r.is_none().then_some(id))
        .collect())
}

/// Syncs, and of the records the restore just made (`absent` before it, here now; with their lists
/// here) returns how many the server's `purged` took away again, not back under a new ID, and how
/// many of those the engine kept in Drafts.
async fn purged_ones(
    ctx: &Ctx,
    engine: &Engine,
    absent: Vec<(String, String)>,
) -> Result<(usize, usize), ensydo_kernel::sync::engine::EngineError> {
    let still: BTreeSet<_> = missing(engine, absent.iter().cloned())
        .await?
        .into_iter()
        .collect();
    let made: Vec<_> = absent.into_iter().filter(|r| !still.contains(r)).collect();
    if made.is_empty() {
        return Ok((0, 0));
    }
    if let Err(e) = engine.sync().await {
        // Offline: what was restored stays, and goes out with the next sync.
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("sync: {}", Failure::from_engine(&e).code));
        return Ok((0, 0));
    }
    let mut gone = BTreeSet::new();
    for (id, space) in missing(engine, made.into_iter()).await? {
        if engine.restored_as(&id, &space).await?.is_none() {
            gone.insert(id);
        }
    }
    if gone.is_empty() {
        return Ok((0, 0));
    }
    let in_drafts = engine
        .rescued()
        .await?
        .iter()
        .filter(|k| gone.contains(&k.id) && k.context != Some(true))
        .count();
    Ok((gone.len(), in_drafts))
}

/// The manifest's user and spaces, as `restoreBackup` takes them.
fn backup_info(manifest: &Value) -> Result<BackupInfo, Failure> {
    let bad = || Failure::code("not_a_backup");
    let user_id = manifest
        .get("userId")
        .and_then(Value::as_str)
        .ok_or_else(bad)?
        .to_owned();
    let mut spaces = IndexMap::new();
    for s in manifest
        .get("spaces")
        .and_then(Value::as_array)
        .ok_or_else(bad)?
    {
        let id = s.get("id").and_then(Value::as_str).ok_or_else(bad)?;
        let space: BackupSpace = serde_json::from_value(serde_json::json!({
            "kind": s.get("kind"),
            "role": s.get("role"),
        }))
        .map_err(|_| bad())?;
        spaces.insert(id.to_owned(), space);
    }
    Ok(BackupInfo { user_id, spaces })
}

/// Replaces `file` with `bytes`, a piece at a time.
async fn write_file(ctx: &Ctx, file: &str, bytes: &[u8]) -> Result<(), Failure> {
    ctx.api
        .ask(
            Effect::Transfer(TransferOp::Discard {
                file: file.to_owned(),
            }),
            Expects::Done,
        )
        .await;
    // An empty entry is still a file.
    let pieces: Vec<&[u8]> = if bytes.is_empty() {
        vec![bytes]
    } else {
        bytes.chunks(CHUNK).collect()
    };
    for piece in pieces {
        let op = TransferOp::Append {
            file: file.to_owned(),
            bytes: Bytes(piece.to_vec()),
        };
        match ctx.api.ask(Effect::Transfer(op), Expects::Done).await {
            Answer::Done => {}
            Answer::Failed { message } => {
                return Err(Failure {
                    message: Some(message),
                    ..Failure::code("file_io")
                });
            }
            _ => return Err(Failure::code("file_io")),
        }
    }
    Ok(())
}

/// The whole of `file`; more than `cap` bytes is `not_a_backup` (the entry's cap).
async fn read_file(ctx: &Ctx, file: &str, cap: u64) -> Result<Vec<u8>, Failure> {
    let mut out = Vec::new();
    loop {
        let op = TransferOp::Read {
            file: file.to_owned(),
            offset: out.len() as u64,
            len: u32::try_from(CHUNK).unwrap_or(u32::MAX),
        };
        match ctx.api.ask(Effect::Transfer(op), Expects::Chunk).await {
            Answer::Chunk { bytes } if bytes.0.is_empty() => return Ok(out),
            Answer::Chunk { bytes } => {
                out.extend_from_slice(&bytes.0);
                if out.len() as u64 > cap {
                    return Err(Failure::code("not_a_backup"));
                }
            }
            Answer::Failed { message } => {
                return Err(Failure {
                    message: Some(message),
                    ..Failure::code("file_io")
                });
            }
            _ => return Err(Failure::code("file_io")),
        }
    }
}
