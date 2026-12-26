//! Unlocking with the recovery key at sign-in (the web's PassphraseScreen in `recover` mode after
//! a login, `account.recover`): the password signs in, but the key blob's login slot doesn't open
//! with it, because an admin set a new password or a separate passphrase from before still wraps
//! it. The sign-in's session and login keys wait here (never in the model, never sent to the
//! shell) until the recovery key (or another device, `device_link.rs`) opens the master key,
//! which is then wrapped with the password's keys, so the password unlocks from then on.

use ensydo_kernel::account::{AccountApi, bind_device, replace_passphrase_slot};
use ensydo_kernel::keys::{
    old_slot, unwrap_recovery_slot, wrap_with_login_key, wrap_with_recovery_key,
};
use ensydo_kernel::legacy_labels::AllLoginKeys;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::keys::{KeyBlob, KeysResponse, UnlockSlot};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use super::api::Failure;
use super::device_link::{Asked, drop_asked};
use super::{
    Ctx, Outcome, Password, Sensitive, keep_master_key, key_failure, open_with_recovery_key,
};

/// Why the password doesn't open the data (the web's `pass_password_reset` and
/// `pass_passphrase_gone`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecoverReason {
    /// The password was set anew (by the server's admin) and the data's key wasn't moved to it.
    PasswordReset,
    /// A separate passphrase from before wraps the data's key.
    Passphrase,
}

/// A sign-in waiting for its recovery key: the session the server made, the password's keys, and
/// the link it asked another device with, if any.
pub(super) struct Waiting {
    keys: AllLoginKeys,
    pub(super) token: Sensitive,
    device: Option<String>,
    reason: RecoverReason,
    pub(super) asked: Option<Asked>,
    /// The master key another device sent, kept while the sign-in couldn't end with it (offline
    /// after the link answered, which it does only once): the next check ends it.
    pub(super) opened: Option<Zeroizing<Vec<u8>>>,
}

/// Whether a sign-in's failure to open the keys is one the recovery key mends: the login slot
/// doesn't open with this password (`wrong_password`), or a passphrase slot wraps the key.
pub(super) fn reason(failure: &Failure) -> Option<RecoverReason> {
    match failure.code.as_str() {
        "wrong_password" => Some(RecoverReason::PasswordReset),
        "not_password_account" => Some(RecoverReason::Passphrase),
        _ => None,
    }
}

/// Keeps the signed-in session and its keys for [`unlock_with_recovery_key`].
pub(super) fn wait(
    ctx: &Ctx,
    reason: RecoverReason,
    keys: AllLoginKeys,
    token: Sensitive,
    device: Option<String>,
) -> Outcome {
    *ctx.recover.borrow_mut() = Some(Waiting {
        keys,
        token,
        device,
        reason,
        asked: None,
        opened: None,
    });
    Outcome::NeedsRecoveryKey { reason }
}

/// The waiting sign-in, taken out until [`put_back`]; its session is the one requests go with.
pub(super) fn take(ctx: &Ctx) -> Option<Waiting> {
    let waiting = ctx.recover.borrow_mut().take()?;
    ctx.api.sign_in(waiting.token.expose());
    Some(waiting)
}

pub(super) fn put_back(ctx: &Ctx, waiting: Waiting) {
    *ctx.recover.borrow_mut() = Some(waiting);
}

/// [`super::Event::UnlockWithRecoveryKey`]. A failure (a wrong key, offline) leaves the sign-in
/// waiting, so the key may be typed again.
pub(super) async fn unlock_with_recovery_key(
    ctx: &mut Ctx,
    recovery_key: &Password,
) -> Result<Outcome, Failure> {
    let Some(mut waiting) = take(ctx) else {
        return Err(Failure::code("no_sign_in"));
    };
    let opened = with_recovery_key(ctx, &waiting, recovery_key).await;
    match opened {
        Ok(outcome) => {
            // A link asked meanwhile isn't needed any more.
            if let Some(asked) = waiting.asked.take() {
                drop_asked(ctx, &asked).await;
            }
            Ok(outcome)
        }
        Err(failure) => {
            put_back(ctx, waiting);
            Err(failure)
        }
    }
}

/// The stored blob, which the password's login slot will go into.
async fn stored(ctx: &Ctx) -> Result<KeysResponse, Failure> {
    ctx.api
        .get_keys()
        .await
        .map_err(|e| Failure::from_engine(&e))?
        .ok_or_else(|| Failure::code("keys_changed"))
}

/// The recovery key opens the stored blob's recovery slot; then [`finish`], where the new login
/// slot must be saved.
async fn with_recovery_key(
    ctx: &mut Ctx,
    waiting: &Waiting,
    recovery_key: &Password,
) -> Result<Outcome, Failure> {
    let stored = stored(ctx).await?;
    let master_key = open_with_recovery_key(&stored.blob.recovery, recovery_key)?;
    let stored = relabel_recovery(ctx, stored, &master_key, recovery_key).await;
    finish(ctx, waiting, &master_key, Some(stored)).await
}

/// A recovery slot sealed with todo's labels (the app's former name) is sealed anew with Ensydo's
/// while the key is at hand (the web's `relabel`): checked before it replaces the old one, saved
/// against the blob's rev; best effort, the next recovery tries again. The blob as it is now.
async fn relabel_recovery(
    ctx: &mut Ctx,
    stored: KeysResponse,
    master_key: &[u8],
    recovery_key: &Password,
) -> KeysResponse {
    if !old_slot(stored.blob.recovery.labels) {
        return stored;
    }
    let recovery = match wrap_with_recovery_key(&mut ctx.rng, master_key, &recovery_key.0) {
        Ok(slot) if unwrap_recovery_slot(&slot, &recovery_key.0).is_ok() => slot,
        Ok(_) => return warned(ctx, stored, "the new slot doesn't open"),
        Err(e) => return warned(ctx, stored, &e.to_string()),
    };
    let blob = KeyBlob {
        recovery,
        ..stored.blob.clone()
    };
    match ctx.api.put_keys(&blob, stored.rev).await {
        Ok(Some(rev)) => KeysResponse { blob, rev },
        Ok(None) => warned(ctx, stored, "keys_changed"),
        Err(e) => warned(ctx, stored, &e.to_string()),
    }
}

fn warned(ctx: &Ctx, stored: KeysResponse, why: &str) -> KeysResponse {
    ctx.api.warnings.borrow_mut().push(format!(
        "sealing the recovery slot with the new labels failed: {why}"
    ));
    stored
}

/// Ends the waiting sign-in with the master key: a new login slot under the password's keys (the
/// recovery slot stays as it is), saved against the blob's rev; then the device is bound and the
/// key kept, as a sign-in ends. With `stored` the save must work (`keys_changed` if another device
/// changed the blob meanwhile); without, the blob is fetched and a failed save only warns (the
/// web's `moveToLoginKey`, after another device unlocked: the recovery key is asked next time).
pub(super) async fn finish(
    ctx: &mut Ctx,
    waiting: &Waiting,
    master_key: &[u8],
    stored: Option<KeysResponse>,
) -> Result<Outcome, Failure> {
    let me = ctx.api.ok(Method::Get, "/me", None).await?;
    let Some(user_id) = me.get("id").and_then(Value::as_str).map(str::to_owned) else {
        return Err(Failure::code("bad_answer"));
    };
    super::refuse_bound(ctx, &user_id).await?;
    let must = stored.is_some();
    let moved = match stored {
        Some(stored) => move_to_password(ctx, waiting, master_key, &stored).await,
        None => match self::stored(ctx).await {
            Ok(stored) => move_to_password(ctx, waiting, master_key, &stored).await,
            Err(failure) => Err(failure),
        },
    };
    if let Err(failure) = moved {
        if must {
            return Err(failure);
        }
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("moving the data to the password: {}", failure.code));
    }
    bind_device(&mut ctx.rng, &ctx.meta, &ctx.api, &user_id, master_key)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    keep_master_key(ctx, master_key)?;
    Ok(Outcome::SignedIn {
        user_id,
        token: waiting.token.clone(),
        device: waiting.device.clone(),
        recovery_key: None,
        revoked: None,
        backup_left: None,
    })
}

async fn move_to_password(
    ctx: &mut Ctx,
    waiting: &Waiting,
    master_key: &[u8],
    stored: &KeysResponse,
) -> Result<(), Failure> {
    let slot = wrap_with_login_key(
        &mut ctx.rng,
        master_key,
        waiting.keys.now.wrap_key.as_slice(),
        &waiting.keys.kdf,
    )
    .map_err(|e| key_failure(&e))?;
    replace_passphrase_slot(&ctx.api, stored, UnlockSlot::Login(slot))
        .await
        .map_err(|e| Failure::from_engine(&e))?
        .map(|_| ())
        .ok_or_else(|| Failure::code("keys_changed"))
}

/// [`super::Event::DropSignIn`]: the waiting sign-in goes, with the link it asked and its session
/// on the server (a failure there only warns: the session expires on its own). Ends signed out.
pub(super) async fn drop_sign_in(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    *ctx.pending.borrow_mut() = None;
    if let Some(mut waiting) = take(ctx) {
        if let Some(asked) = waiting.asked.take() {
            drop_asked(ctx, &asked).await;
        }
        if let Err(e) = ctx.api.ok(Method::Post, "/auth/logout", None).await {
            ctx.api
                .warnings
                .borrow_mut()
                .push(format!("logout: {}", e.code));
        }
    }
    Ok(Outcome::SignedOut)
}

impl std::fmt::Debug for Waiting {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Waiting")
            .field("reason", &self.reason)
            .finish_non_exhaustive()
    }
}
