//! The recovery key in Settings: a new one (`account.newRecoveryKey`, KeySettings.svelte), saved
//! once typed in again (RecoveryKeyForm.svelte's confirm step), the check that the user still has
//! it (`account.checkRecoveryKey`, RecoveryCheckDialog.svelte) and its schedule
//! (`recovery-check.ts`, [`super::recovery_check`]).
//!
//! The checks are the web's: the current password proves who makes a new key (the server's
//! `POST /auth/password/verify`, which the web's "Confirm it's you" sends, and which the key blob's
//! replacement needs) and must open the account's key blob to the master key in memory
//! (`confirmSecret`); the blob is replaced only if nobody changed it since it was checked (the
//! server's `rev`), and only with a key typed in again that opens the new slot.

use std::rc::Rc;

use ensydo_kernel::account::{AccountApi as _, replace_recovery_slot};
use ensydo_kernel::keys::{
    KeyError, generate_recovery_key, unwrap_recovery_slot, unwrap_with_login_key, uses_login_key,
    wrap_with_recovery_key,
};
use ensydo_kernel::repo::settings::{settings_fields, settings_record_id, update_settings};
use ensydo_kernel::sodium::memcmp;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::keys::{KeysResponse, RecoverySlot};
use serde_json::{Map, Value};

use super::api::Failure;
use super::recovery_check::{self, Seen};
use super::{Ctx, Outcome, Password, Sensitive, insert, key_failure, login_params, open_engine};
use crate::boundary::{Effect, SyncOp};
use crate::features::sync::{Call as SyncCall, Engine};

/// A new recovery key's slot, waiting to be saved, with the blob as it was checked: if another
/// device changes the blob meanwhile, the user starts over (`newRecoveryKey`'s `checked`).
pub(super) struct NewRecovery {
    /// `None`: a local profile's key, kept on this device ([`super::backup`]).
    pub(super) checked: Option<KeysResponse>,
    pub(super) slot: RecoverySlot,
}

/// Whether `opened` is the master key in memory (`isMasterKey`), compared in constant time;
/// `locked` without one.
pub(super) fn is_master_key(ctx: &Ctx, opened: &[u8]) -> Result<bool, Failure> {
    let master = ctx.master_key.borrow();
    let master = master.as_ref().ok_or_else(|| Failure::code("locked"))?;
    Ok(memcmp(master.as_slice(), opened))
}

/// The account's key blob from the server; `no_keys` when it has none.
async fn stored_keys(ctx: &Ctx) -> Result<KeysResponse, Failure> {
    ctx.api
        .get_keys()
        .await
        .map_err(|e| Failure::from_engine(&e))?
        .ok_or_else(|| Failure::code("no_keys"))
}

/// [`super::Event::NewRecoveryKey`].
pub(super) async fn new_recovery_key(
    ctx: &mut Ctx,
    email: &str,
    current: &Password,
) -> Result<Outcome, Failure> {
    // Only while unlocked: the new slot wraps the master key in memory.
    is_master_key(ctx, &[])?;
    let params = login_params(&ctx.api, email).await?;
    let keys = ctx.api.login_keys(email, current, &params, false).await?;
    // "Confirm it's you" (ReauthDialog's password): the server checks the password, and the
    // session counts as freshly signed in, which replacing the blob needs.
    let mut body = Map::new();
    body.insert("password".into(), keys.now.auth_key.clone().into());
    insert(
        &mut body,
        "oldPassword",
        keys.old.as_ref().map(|o| o.auth_key.clone()),
    );
    let (status, json) = ctx
        .api
        .fetch(
            Method::Post,
            "/auth/password/verify",
            Some(&Value::Object(body)),
        )
        .await?;
    if !(200..300).contains(&status) {
        return Err(Failure::of(status, &json));
    }
    // `confirmSecret`: the password opens the blob's login slot to the master key in memory.
    let stored = stored_keys(ctx).await?;
    if !uses_login_key(&stored.blob) {
        return Err(Failure::code("wrong_password"));
    }
    let opened = unwrap_with_login_key(
        &stored.blob,
        keys.now.wrap_key.as_slice(),
        keys.old.as_ref().map(|o| o.wrap_key.as_slice()),
    )
    .map_err(|e| key_failure(&e))?;
    if !is_master_key(ctx, &opened)? {
        return Err(Failure::code("wrong_password"));
    }
    let recovery_key = generate_recovery_key(&mut ctx.rng).map_err(|e| key_failure(&e))?;
    let slot = {
        let master = ctx.master_key.borrow();
        let master = master.as_ref().ok_or_else(|| Failure::code("locked"))?;
        wrap_with_recovery_key(&mut ctx.rng, master.as_slice(), &recovery_key)
            .map_err(|e| key_failure(&e))?
    };
    *ctx.recovery.borrow_mut() = Some(NewRecovery {
        checked: Some(stored),
        slot,
    });
    Ok(Outcome::RecoveryKey {
        recovery_key: Sensitive::from(recovery_key),
    })
}

/// [`super::Event::SaveRecoveryKey`].
pub(super) async fn save_recovery_key(ctx: &mut Ctx, typed: &Password) -> Result<Outcome, Failure> {
    let (checked, slot) = {
        let pending = ctx.recovery.borrow();
        let pending = pending
            .as_ref()
            .ok_or_else(|| Failure::code("no_new_key"))?;
        (pending.checked.clone(), pending.slot.clone())
    };
    // Typed in again (`sameRecoveryKey`): it must open the new slot to the master key.
    match unwrap_recovery_slot(&slot, typed.0.as_str()) {
        Ok(opened) if is_master_key(ctx, &opened)? => {}
        Ok(_) | Err(KeyError::WrongRecoveryKey | KeyError::MalformedRecoveryKey) => {
            return Err(Failure::code("not_same"));
        }
        Err(e) => return Err(key_failure(&e)),
    }
    let Some(checked) = checked else {
        // A local profile's: kept on this device, where its backups find it.
        super::backup::keep_local_recovery(ctx, &slot).await?;
        ctx.recovery.borrow_mut().take();
        let now = ctx.now;
        change_seen(ctx, |seen| Some(recovery_check::made_new(seen, now))).await;
        return Ok(Outcome::RecoveryKeySaved);
    };
    match replace_recovery_slot(&ctx.api, &checked, slot.clone()).await {
        Ok(Some(_)) => {}
        // An earlier try was saved and only its answer got lost: this key is the one that works.
        Ok(None) if stored_keys(ctx).await?.blob.recovery == slot => {}
        // Another device changed the keys since they were checked: the old key still works.
        Ok(None) => {
            ctx.recovery.borrow_mut().take();
            return Err(Failure::code("keys_changed"));
        }
        // Offline, or the session's sign-in is too old by now (`reauth_required`): it can be
        // tried again.
        Err(e) => return Err(Failure::from_engine(&e)),
    }
    ctx.recovery.borrow_mut().take();
    // A new key: the checks start over (`restartsChecks`).
    let now = ctx.now;
    change_seen(ctx, |seen| Some(recovery_check::made_new(seen, now))).await;
    Ok(Outcome::RecoveryKeySaved)
}

/// [`super::Event::CheckRecoveryKey`]: whether `typed` opens the account's recovery slot to the
/// master key in memory. Changes nothing and sends nothing, except the schedule on a right answer.
pub(super) async fn check_recovery_key(
    ctx: &mut Ctx,
    typed: &Password,
) -> Result<Outcome, Failure> {
    is_master_key(ctx, &[])?;
    // A local profile's slot is on this device; an account's in its key blob.
    let slot = match super::backup::local_recovery(ctx).await? {
        Some(slot) => slot,
        None => stored_keys(ctx).await?.blob.recovery,
    };
    let right = match unwrap_recovery_slot(&slot, typed.0.as_str()) {
        Ok(opened) => is_master_key(ctx, &opened)?,
        Err(KeyError::WrongRecoveryKey) => false,
        Err(e) => return Err(key_failure(&e)),
    };
    if right {
        let now = ctx.now;
        change_seen(ctx, |seen| Some(recovery_check::checked(seen, now))).await;
    }
    Ok(Outcome::RecoveryKeyChecked { right })
}

/// [`super::Event::RecoveryCheckDue`]: whether the check is due now (`showRecoveryCheck`); the
/// first time the account is seen, the schedule starts instead.
pub(super) async fn recovery_check_due(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    let now = ctx.now;
    let mut due = false;
    change_seen(ctx, |seen| {
        let started = recovery_check::start_from(seen, now);
        due = started.is_none() && recovery_check::due(seen, now);
        started
    })
    .await;
    Ok(Outcome::RecoveryCheck { due })
}

/// [`super::Event::RecoveryCheckLater`]: Not now, ✕, or I can't find it.
pub(super) async fn recovery_check_later(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    let now = ctx.now;
    change_seen(ctx, |seen| Some(recovery_check::later(seen, now))).await;
    Ok(Outcome::RecoveryCheck { due: false })
}

/// Changes the synced `tipsSeen` (`synced.tipsSeen.current = …`) when `change` gives a new one,
/// and tells the screens and the sync, as the settings' own write does. Best effort, as the web's:
/// a failure is a warning, never the flow's.
pub(super) async fn change_seen(ctx: &Ctx, change: impl FnOnce(&Seen) -> Option<Seen>) {
    let Some(engine) = open_engine(ctx).await else {
        return;
    };
    if let Err(e) = write_seen(&engine, change).await {
        ctx.api.warnings.borrow_mut().push(format!("tipsSeen: {e}"));
        return;
    }
    if let Ok(id) = settings_record_id(engine.as_ref()).await {
        ctx.api.tell(Effect::Sync(SyncOp::Done {
            call: SyncCall::Write { id },
            error: None,
        }));
        ctx.api.tell(Effect::Sync(SyncOp::PushSoon));
    }
}

async fn write_seen(
    engine: &Rc<Engine>,
    change: impl FnOnce(&Seen) -> Option<Seen>,
) -> Result<(), ensydo_kernel::sync::engine::EngineError> {
    let fields = settings_fields(engine.as_ref()).await?;
    let seen = fields
        .as_ref()
        .and_then(|f| f.get("tipsSeen"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let Some(next) = change(&seen) else {
        return Ok(());
    };
    let mut changes = Map::new();
    changes.insert("tipsSeen".to_owned(), Value::Object(next));
    update_settings(engine.as_ref(), &changes).await
}
