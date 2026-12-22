//! Passkeys (m6z6i52m): signing in with one (its PRF output unlocks the data), the account's
//! list (adding one, making one unlock, removing one), re-authenticating with one before a
//! sign-in change, and opening the data with one in a password reset. Mirrors the web's
//! `passkeys.ts` (`signInWithPasskey`, `openWithPasskey`, `addPasskey`, `enablePasskeyUnlock`,
//! `removePasskey`, `reauthWithPasskey`, `prfFor`) and `ResetPassword.svelte`'s `usePasskey`,
//! with the same kernel functions (`wrap_with_passkey`, `unwrap_with_passkey`) and checks.
//!
//! The ceremony itself is the shell's: [`crate::Effect::Passkey`] hands it WebAuthn's options as JSON,
//! with the PRF extension's inputs added here, and the shell answers with the authenticator's
//! JSON ([`crate::Answer::Passkey`], WebAuthn in a browser, Credential Manager on Android) or why not
//! ([`crate::Answer::PasskeyFailed`]: `cancelled`, `none`, `exists`, `failed`). The PRF output is taken
//! out of every answer before it goes to the server, and never leaves the core: it opens or
//! seals the passkey's slot here.

use ensydo_kernel::encoding::{from_base64_url, to_base64_url};
use ensydo_kernel::keys::{
    PASSKEY_PRF_INPUT, derive_identity, old_slot, unwrap_with_passkey, wrap_with_passkey,
};
use ensydo_kernel::legacy_labels::OLD_PASSKEY_PRF_INPUT;
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::transport::{Method, encode_uri_component};
use ensydo_types::keys::PasskeySlot;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::api::{Api, Failure};
use super::{Ctx, Outcome, Password, Sensitive, check_reset, keep_master_key, reset_failure};

/// What a flow asks of the platform's passkeys ([`crate::Effect::Passkey`]): WebAuthn's
/// `navigator.credentials.create()` or `.get()`, with options as WebAuthn's JSON
/// (`PublicKeyCredentialCreationOptionsJSON`, `…RequestOptionsJSON`). Answered with
/// [`crate::Answer::Passkey`] (the credential as WebAuthn's JSON, PRF results included, base64url)
/// or [`crate::Answer::PasskeyFailed`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PasskeyOp {
    /// Registers a new passkey.
    Create {
        /// The options, as JSON.
        request: String,
    },
    /// Signs with one of the user's passkeys.
    Get {
        /// The options, as JSON.
        request: String,
        /// Only a passkey on this device, without offering others (or a QR code): asked when
        /// the sign-in opens, without a tap. None here: `cancelled`.
        immediate: bool,
    },
}

/// `PasskeyInfo` (protocol.ts): one of the account's passkeys, as the server lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasskeyInfo {
    /// The credential id (base64url).
    pub id: String,
    /// The authenticator's kind; all zeros when it doesn't say.
    #[serde(default)]
    pub aaguid: Option<String>,
    /// Synced between devices.
    #[serde(default)]
    pub backed_up: bool,
    /// Where it may be looked for.
    #[serde(default)]
    pub transports: Vec<String>,
    /// When it was added (ISO).
    pub created_at: String,
    /// When it last signed in or unlocked (ISO).
    #[serde(default)]
    pub last_used_at: Option<String>,
    /// The master key sealed with its PRF output; none: it only signs in.
    #[serde(default)]
    pub key: Option<PasskeySlot>,
}

/// A passkey opened the data during a password reset ([`super::Event::ResetPasskey`]): kept
/// until [`super::Event::ResetPassword`] with the same link takes it. Never in `Debug`.
pub(super) struct ResetKey {
    pub(super) token: Zeroizing<String>,
    pub(super) passkey: String,
    pub(super) master_key: Zeroizing<Vec<u8>>,
}

/// The PRF extension's inputs (`prfBothJson`): Ensydo's, and with `both` todo's as `second`, so
/// a slot sealed with the old input opens and is sealed again for the new one.
fn prf_eval(both: bool) -> Value {
    let first = to_base64_url(PASSKEY_PRF_INPUT);
    if both {
        let second = to_base64_url(OLD_PASSKEY_PRF_INPUT);
        json!({ "eval": { "first": first, "second": second } })
    } else {
        json!({ "eval": { "first": first } })
    }
}

/// The shell's request: the server's options with the PRF extension (`nativeRequest`).
fn request(options: &Value, both: bool) -> Result<String, Failure> {
    let mut options = options.clone();
    let obj = options
        .as_object_mut()
        .ok_or_else(|| Failure::code("bad_answer"))?;
    let ext = obj
        .entry("extensions")
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    let ext = ext
        .as_object_mut()
        .ok_or_else(|| Failure::code("bad_answer"))?;
    ext.insert("prf".to_owned(), prf_eval(both));
    serde_json::to_string(&options).map_err(|_| Failure::code("encode"))
}

/// An authenticator's answer split (`splitPrf`): what the server may see, and the PRF outputs.
struct Split {
    /// The credential without its extension results.
    credential: Value,
    /// Its id.
    id: String,
    prf: Option<Zeroizing<Vec<u8>>>,
    prf_old: Option<Zeroizing<Vec<u8>>>,
    /// The authenticator has PRF, even if it gave no output now.
    prf_enabled: bool,
}

/// A PRF result taken out of the answer: its text wiped once decoded.
fn take_bytes(value: Option<&mut Value>) -> Result<Option<Zeroizing<Vec<u8>>>, Failure> {
    let Some(Value::String(text)) = value.map(Value::take) else {
        return Ok(None);
    };
    let text = Zeroizing::new(text);
    from_base64_url(&text)
        .map(|b| Some(Zeroizing::new(b)))
        .map_err(|_| Failure::code("bad_answer"))
}

fn split(response: &Sensitive) -> Result<Split, Failure> {
    let mut credential: Value =
        serde_json::from_str(response.expose()).map_err(|_| Failure::code("bad_answer"))?;
    let obj = credential
        .as_object_mut()
        .ok_or_else(|| Failure::code("bad_answer"))?;
    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| Failure::code("bad_answer"))?
        .to_owned();
    let mut ext = obj
        .insert("clientExtensionResults".to_owned(), json!({}))
        .unwrap_or(Value::Null);
    let prf = take_bytes(ext.pointer_mut("/prf/results/first"))?;
    let prf_old = take_bytes(ext.pointer_mut("/prf/results/second"))?;
    let enabled = ext.pointer("/prf/enabled").and_then(Value::as_bool) == Some(true);
    Ok(Split {
        credential,
        id,
        prf_enabled: prf.is_some() || enabled,
        prf,
        prf_old,
    })
}

/// Whether a ceremony on the server at `host` may use `rp_id`: the host itself or a domain
/// above it (`host` ends with `.` and `rp_id`), the web's `isDomainOf` (`apps/web/src/lib/passkeys.ts`).
pub fn rp_id_allowed(rp_id: &str, host: &str) -> bool {
    !rp_id.is_empty()
        && (host == rp_id
            || host
                .strip_suffix(rp_id)
                .is_some_and(|label| label.ends_with('.')))
}

/// The RP ID a request names (`rpId` of a `get`, `rp.id` of a `create`) is allowed on `host`
/// ([`rp_id_allowed`]), else `failed`, as the web's `ownDomain`. A `get` without an `rpId` is
/// asked for the server's own host (the shell fills it in), which the rule allows.
fn check_rp_id(op: &PasskeyOp, host: &str) -> Result<(), Failure> {
    let (PasskeyOp::Get { request, .. } | PasskeyOp::Create { request }) = op;
    let json: Value = serde_json::from_str(request).map_err(|_| Failure::code("bad_answer"))?;
    let named = match op {
        PasskeyOp::Get { .. } => match json.get("rpId") {
            None => return Ok(()),
            named => named,
        },
        PasskeyOp::Create { .. } => json.pointer("/rp/id"),
    };
    match named.and_then(Value::as_str) {
        Some(rp_id) if rp_id_allowed(rp_id, host) => Ok(()),
        _ => Err(Failure::code("failed")),
    }
}

/// Asks the shell for a ceremony on the server at `host` (its RP ID checked first,
/// [`check_rp_id`]) and splits its answer.
async fn ceremony(api: &Api, host: &str, op: PasskeyOp) -> Result<Split, Failure> {
    check_rp_id(&op, host)?;
    split(&api.passkey(op).await?)
}

/// A ceremony's server step that failed (`failure()`): too many tries, a passkey the server
/// doesn't know, a session that must sign in again; anything else `failed`.
fn refused(status: u16, json: &Value) -> Failure {
    let failure = Failure::of(status, json);
    match failure.code.as_str() {
        "too_many_attempts" | "unknown_passkey" | "reauth_required" | "unreachable" => failure,
        _ => Failure {
            code: "failed".to_owned(),
            ..failure
        },
    }
}

/// POSTs to a ceremony's step; its JSON, or [`refused`].
async fn step(api: &Api, path: &str, body: Option<&Value>) -> Result<Value, Failure> {
    let (status, json) = api.fetch(Method::Post, path, body).await?;
    if (200..300).contains(&status) {
        Ok(json)
    } else {
        Err(refused(status, &json))
    }
}

/// A ceremony's first step's answer: its flow and options.
fn flow_options(json: &Value) -> Result<(String, &Value), Failure> {
    let flow = json.get("flow").and_then(Value::as_str);
    match (flow, json.get("options")) {
        (Some(flow), Some(options)) => Ok((flow.to_owned(), options)),
        _ => Err(Failure::code("bad_answer")),
    }
}

/// A passkey sign-in the server took: its session, the passkey, and the PRF outputs.
struct Login {
    token: Sensitive,
    passkey: PasskeyInfo,
    prf: Option<Zeroizing<Vec<u8>>>,
    prf_old: Option<Zeroizing<Vec<u8>>>,
}

/// `signInWithPasskey`: the challenge, the ceremony (both PRF inputs), the signed challenge.
async fn login(api: &Api, host: &str, immediate: bool) -> Result<Login, Failure> {
    let options = step(api, "/auth/passkey/options", None).await?;
    let (flow, options) = flow_options(&options)?;
    let op = PasskeyOp::Get {
        request: request(options, true)?,
        immediate,
    };
    let answer = match ceremony(api, host, op).await {
        Ok(a) => a,
        // Asked without a tap: no passkey here stays silent.
        Err(f) if immediate && f.code == "none" => return Err(Failure::code("cancelled")),
        Err(f) => return Err(f),
    };
    let body = json!({ "flow": flow, "credential": answer.credential, "app": true });
    let done = step(api, "/auth/passkey", Some(&body)).await?;
    let token = done
        .get("token")
        .and_then(Value::as_str)
        .ok_or_else(|| Failure::code("bad_answer"))?;
    let passkey = done
        .get("passkey")
        .cloned()
        .and_then(|p| serde_json::from_value(p).ok())
        .ok_or_else(|| Failure::code("bad_answer"))?;
    Ok(Login {
        token: Sensitive::from(token),
        passkey,
        prf: answer.prf,
        prf_old: answer.prf_old,
    })
}

/// `openWithPasskey`: the master key from the passkey's slot, and, for a slot sealed with
/// todo's labels, the slot sealed again with Ensydo's (checked to open before it's offered).
/// `passkey_cant_unlock` without a slot or a PRF output; `wrong_passkey` when it doesn't open.
fn open_slot(
    rng: &mut impl Random,
    passkey: &PasskeyInfo,
    prf: Option<&[u8]>,
    prf_old: Option<&[u8]>,
) -> Result<(Zeroizing<Vec<u8>>, Option<PasskeySlot>), Failure> {
    let (Some(slot), Some(prf)) = (&passkey.key, prf) else {
        return Err(Failure::code("passkey_cant_unlock"));
    };
    let wrong = |_| Failure::code("wrong_passkey");
    let master_key = unwrap_with_passkey(slot, prf, &passkey.id, prf_old).map_err(wrong)?;
    if !old_slot(slot.labels) {
        return Ok((master_key, None));
    }
    let resealed = wrap_with_passkey(rng, &master_key, prf, &passkey.id)
        .ok()
        .filter(|s| unwrap_with_passkey(s, prf, &passkey.id, None).is_ok());
    Ok((master_key, resealed))
}

/// Saves a slot sealed again ([`open_slot`]); best effort: the next use tries again.
async fn save_slot(api: &Api, id: &str, slot: &PasskeySlot) -> bool {
    let path = format!("/passkeys/{}/key", encode_uri_component(id));
    match api
        .ok(Method::Put, &path, Some(&json!({ "key": slot })))
        .await
    {
        Ok(_) => true,
        Err(e) => {
            api.warnings
                .borrow_mut()
                .push(format!("passkey slot: {}", e.code));
            false
        }
    }
}

/// Ends a session this flow made and won't use (best effort).
async fn end_session(api: &Api) {
    if let Err(e) = api.ok(Method::Post, "/auth/logout", None).await {
        api.warnings
            .borrow_mut()
            .push(format!("logout: {}", e.code));
    }
}

/// [`super::Event::PasskeySignIn`]: signed in with a passkey, and unlocked with its PRF output
/// (`passkey_cant_unlock` when it can't: the session is ended, the password signs in instead).
pub(super) async fn sign_in(
    ctx: &mut Ctx,
    host: &str,
    immediate: bool,
) -> Result<Outcome, Failure> {
    let login = login(&ctx.api, host, immediate).await?;
    ctx.api.sign_in(login.token.expose());
    match open_session(ctx, &login).await {
        Ok((user_id, email)) => Ok(Outcome::PasskeySignedIn {
            user_id,
            token: login.token,
            email,
        }),
        Err(failure) => {
            // The server made a session this device won't use: end it rather than leave it.
            end_session(&ctx.api).await;
            Err(failure)
        }
    }
}

/// The signed-in part of a passkey sign-in: the user, the master key from the slot, the device
/// binding (the web's `bootUnlock` with `passkeyKey`, then `host.start(mk, { bind: true })`).
async fn open_session(ctx: &mut Ctx, login: &Login) -> Result<(String, String), Failure> {
    let me = ctx.api.ok(Method::Get, "/me", None).await?;
    let field = |name: &str| {
        me.get(name)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| Failure::code("bad_answer"))
    };
    let (user_id, email) = (field("id")?, field("email")?);
    let (master_key, resealed) = open_slot(
        &mut ctx.rng,
        &login.passkey,
        login.prf.as_deref().map(Vec::as_slice),
        login.prf_old.as_deref().map(Vec::as_slice),
    )?;
    // The master key is this account's (its identity is the one the server holds, as a reset
    // checks): another account's slot would bind this device to the wrong keys. An account that
    // never registered its identity has none to check.
    if let Some(public_key) = me.get("publicKey").and_then(Value::as_str) {
        let identity = derive_identity(&master_key).map_err(|e| super::key_failure(&e))?;
        if identity.public_key != public_key {
            return Err(Failure::code("wrong_passkey"));
        }
    }
    if let Some(slot) = &resealed {
        save_slot(&ctx.api, &login.passkey.id, slot).await;
    }
    ensydo_kernel::account::bind_device(&mut ctx.rng, &ctx.meta, &ctx.api, &user_id, &master_key)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    keep_master_key(ctx, &master_key)?;
    Ok((user_id, email))
}

/// `GET /passkeys`.
async fn list(api: &Api) -> Result<Vec<PasskeyInfo>, Failure> {
    let json = api.ok(Method::Get, "/passkeys", None).await?;
    serde_json::from_value(json).map_err(|_| Failure::code("bad_answer"))
}

/// [`super::Event::Passkeys`]: the account's passkeys, and as Settings lists them.
pub(super) async fn passkeys(ctx: &Ctx, now: i64) -> Result<Outcome, Failure> {
    let passkeys = list(&ctx.api).await?;
    #[cfg(feature = "screens")]
    let rows = rows(&passkeys, now);
    #[cfg(not(feature = "screens"))]
    let _ = now;
    Ok(Outcome::Passkeys {
        #[cfg(feature = "screens")]
        rows,
        passkeys,
    })
}

/// The master key this device holds, or `locked`.
fn master_key(ctx: &Ctx) -> Result<Zeroizing<Vec<u8>>, Failure> {
    let key = ctx.master_key.borrow();
    key.as_ref()
        .map(|k| Zeroizing::new(k.to_vec()))
        .ok_or_else(|| Failure::code("locked"))
}

/// `prfFor`: one of `passkeys`' PRF output, without the server (a random challenge nobody
/// checks; only the output matters). `None` when the one picked gave none.
async fn prf_for(
    ctx: &mut Ctx,
    host: &str,
    passkeys: &[&PasskeyInfo],
) -> Result<Option<(String, Zeroizing<Vec<u8>>)>, Failure> {
    // The server's RP ID (`PASSKEY_RP_ID`, else its host): the one its passkeys were made for.
    // Not said: none here, and the shell takes the server's host (the web's `passkeyHost()`).
    let methods = ctx.api.ok(Method::Get, "/auth/methods", None).await?;
    let rp_id = methods.get("passkeyRpId").and_then(Value::as_str);
    let mut challenge = [0_u8; 32];
    ctx.rng.fill(&mut challenge);
    let allow: Vec<Value> = passkeys
        .iter()
        .map(|p| json!({ "id": p.id, "type": "public-key", "transports": p.transports }))
        .collect();
    let mut options = json!({
        "challenge": to_base64_url(&challenge),
        "userVerification": "required",
        "timeout": 300_000,
        "allowCredentials": allow,
    });
    if let (Some(rp_id), Some(o)) = (rp_id, options.as_object_mut()) {
        o.insert("rpId".into(), rp_id.into());
    }
    let op = PasskeyOp::Get {
        request: request(&options, true)?,
        immediate: false,
    };
    let answer = ceremony(&ctx.api, host, op).await?;
    Ok(answer.prf.map(|prf| (answer.id, prf)))
}

/// The master key sealed with `prf` for `passkey`.
fn seal(
    ctx: &mut Ctx,
    master_key: &[u8],
    passkey: &PasskeyInfo,
    prf: &[u8],
) -> Result<PasskeySlot, Failure> {
    wrap_with_passkey(&mut ctx.rng, master_key, prf, &passkey.id)
        .map_err(|e| super::key_failure(&e))
}

/// Saves `slot` as `passkey`'s (`PUT /passkeys/:id/key`).
async fn put_slot(api: &Api, passkey: &mut PasskeyInfo, slot: PasskeySlot) -> Result<(), Failure> {
    let path = format!("/passkeys/{}/key", encode_uri_component(&passkey.id));
    api.ok(Method::Put, &path, Some(&json!({ "key": slot })))
        .await?;
    passkey.key = Some(slot);
    Ok(())
}

/// Seals the master key with `prf` for `passkey` and saves it.
async fn set_slot(
    ctx: &mut Ctx,
    master_key: &[u8],
    passkey: &mut PasskeyInfo,
    prf: &[u8],
) -> Result<(), Failure> {
    let slot = seal(ctx, master_key, passkey, prf)?;
    put_slot(&ctx.api, passkey, slot).await
}

/// [`super::Event::AddPasskey`] (`addPasskey`): registers a passkey; with PRF it unlocks too
/// (a second ask when the authenticator gives the output only on sign-in; cancelling that keeps
/// the passkey, signing in only). `reauth_required` when the session must sign in again first.
pub(super) async fn add(ctx: &mut Ctx, host: &str) -> Result<Outcome, Failure> {
    let master_key = master_key(ctx)?;
    let options = ctx.api.ok(Method::Post, "/passkeys/options", None).await?;
    let (flow, options) = flow_options(&options)?;
    let op = PasskeyOp::Create {
        request: request(options, false)?,
    };
    let answer = ceremony(&ctx.api, host, op).await?;
    let key = match &answer.prf {
        Some(prf) => Some(
            wrap_with_passkey(&mut ctx.rng, &master_key, prf, &answer.id)
                .map_err(|e| super::key_failure(&e))?,
        ),
        None => None,
    };
    let body = json!({ "flow": flow, "credential": answer.credential, "key": key });
    let saved = step(&ctx.api, "/passkeys", Some(&body)).await?;
    let mut passkey: PasskeyInfo =
        serde_json::from_value(saved).map_err(|_| Failure::code("bad_answer"))?;
    if key.is_none() && answer.prf_enabled {
        // PRF is there, but only answers on sign-in (Google Password Manager in Chrome).
        match prf_for(ctx, host, &[&passkey]).await {
            Ok(Some((_, prf))) => {
                let slot = seal(ctx, &master_key, &passkey, &prf)?;
                // Not saved: it signs in only, as the web's `addPasskey` keeps it; unlocking can
                // be added later.
                if let Err(e) = put_slot(&ctx.api, &mut passkey, slot).await {
                    ctx.api
                        .warnings
                        .borrow_mut()
                        .push(format!("passkey slot: {}", e.code));
                }
            }
            Ok(None) => {}
            // Signing in works already; unlocking can be added later.
            Err(f) if f.code == "cancelled" => {}
            Err(f) => return Err(f),
        }
    }
    Ok(Outcome::PasskeyAdded {
        unlocks: passkey.key.is_some(),
        passkey,
    })
}

/// [`super::Event::EnablePasskeyUnlock`] (`enablePasskeyUnlock`): makes a passkey that only
/// signs in unlock too; `unlocks` false when its authenticator has no PRF.
pub(super) async fn enable_unlock(ctx: &mut Ctx, host: &str, id: &str) -> Result<Outcome, Failure> {
    let master_key = master_key(ctx)?;
    let mut passkey = list(&ctx.api)
        .await?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| Failure::code("not_found"))?;
    let Some((_, prf)) = prf_for(ctx, host, &[&passkey]).await? else {
        return Ok(Outcome::PasskeyUnlock { unlocks: false });
    };
    set_slot(ctx, &master_key, &mut passkey, &prf).await?;
    Ok(Outcome::PasskeyUnlock { unlocks: true })
}

/// [`super::Event::RemovePasskey`] (`removePasskey`): one already gone counts as removed.
pub(super) async fn remove(ctx: &Ctx, id: &str) -> Result<Outcome, Failure> {
    let path = format!("/passkeys/{}", encode_uri_component(id));
    match ctx.api.fetch(Method::Delete, &path, None).await? {
        (200..300 | 404, _) => Ok(Outcome::PasskeyRemoved),
        (status, json) => Err(Failure::of(status, &json)),
    }
}

/// [`super::Event::ReauthPasskey`] (`reauthWithPasskey`): proves who the user is with one of
/// their passkeys, so the session counts as freshly signed in. `none` without a passkey.
pub(super) async fn reauth(ctx: &Ctx, host: &str) -> Result<Outcome, Failure> {
    let (status, json) = ctx
        .api
        .fetch(Method::Post, "/session/reauth/passkey/options", None)
        .await?;
    if status == 400 {
        return Err(Failure::code("none"));
    }
    if !(200..300).contains(&status) {
        return Err(refused(status, &json));
    }
    let (flow, options) = flow_options(&json)?;
    let op = PasskeyOp::Get {
        request: request(options, true)?,
        immediate: false,
    };
    let answer = ceremony(&ctx.api, host, op).await?;
    let body = json!({ "flow": flow, "credential": answer.credential });
    step(&ctx.api, "/session/reauth/passkey", Some(&body)).await?;
    Ok(Outcome::Reauthed)
}

/// [`super::Event::ResetPasskey`] (`usePasskey`): a passkey instead of the recovery key in a
/// password reset. Signs in with it to get its slot (that session is ended again), opens the
/// master key, and checks it's this account's (`wrong_passkey`: another account's would replace
/// this one's data); kept for [`super::Event::ResetPassword`] with `passkey`.
pub(super) async fn reset(
    ctx: &mut Ctx,
    host: &str,
    token: &Password,
    email: &str,
) -> Result<Outcome, Failure> {
    let check = check_reset(&ctx.api, &token.0, email)
        .await
        .map_err(reset_failure)?;
    let Some(public_key) = check.keys.as_ref().and(check.public_key.as_deref()) else {
        return Err(Failure::code("passkey_cant_unlock"));
    };
    let login = login(&ctx.api, host, false).await?;
    ctx.api.sign_in(login.token.expose());
    let opened = open_slot(
        &mut ctx.rng,
        &login.passkey,
        login.prf.as_deref().map(Vec::as_slice),
        login.prf_old.as_deref().map(Vec::as_slice),
    );
    if let Ok((_, Some(slot))) = &opened {
        save_slot(&ctx.api, &login.passkey.id, slot).await;
    }
    // The reset signs in anew; this session isn't needed.
    end_session(&ctx.api).await;
    let (master_key, _) = opened?;
    let identity = derive_identity(&master_key).map_err(|e| super::key_failure(&e))?;
    if identity.public_key != public_key {
        return Err(Failure::code("wrong_passkey"));
    }
    *ctx.reset_key.borrow_mut() = Some(ResetKey {
        token: token.0.clone(),
        passkey: login.passkey.id,
        master_key,
    });
    Ok(Outcome::ResetPasskeyOpened)
}

#[cfg(feature = "screens")]
pub use self::screens::{PasskeyRow, provider, rows};

#[cfg(feature = "screens")]
mod screens {
    use serde::{Deserialize, Serialize};

    use super::PasskeyInfo;
    use crate::ago::{Ago, ago};

    /// One passkey as Settings › Passkeys lists it (`PasskeyList.svelte`).
    #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PasskeyRow {
        /// The passkey, for removing it or making it unlock.
        pub id: String,
        /// Where it lives (`passkeyProvider`); `None`: the generic "Passkey".
        pub provider: Option<String>,
        /// It unlocks too ("Signs in and unlocks"), else "Signs in only" and "Unlock with it too".
        pub unlocks: bool,
        /// When it was added; `None` for just now.
        pub created: Option<Ago>,
        /// It was used ("last used …"), else "not used yet".
        pub used: bool,
        /// When it was last used; `None` for just now.
        pub used_ago: Option<Ago>,
    }

    /// The list at `now` (ms), in the server's order.
    #[must_use]
    pub fn rows(passkeys: &[PasskeyInfo], now: i64) -> Vec<PasskeyRow> {
        #[expect(
            clippy::cast_precision_loss,
            reason = "a time in ms is well inside f64's exact integers"
        )]
        let now = now as f64;
        passkeys
            .iter()
            .map(|p| PasskeyRow {
                id: p.id.clone(),
                provider: p.aaguid.as_deref().and_then(provider).map(str::to_owned),
                unlocks: p.key.is_some(),
                created: ago(&p.created_at, now),
                used: p.last_used_at.is_some(),
                used_ago: p.last_used_at.as_deref().and_then(|at| ago(at, now)),
            })
            .collect()
    }

    /// `passkey-names.ts`: common providers by AAGUID (the test keeps the two lists equal).
    pub(super) const NAMES: &[(&str, &str)] = &[
        (
            "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4",
            "Google Password Manager",
        ),
        ("fbfc3007-154e-4ecc-8c0b-6e020557d7bd", "iCloud Keychain"),
        ("dd4ec289-e01d-41c9-bb89-70fa845d4bf2", "iCloud Keychain"),
        ("adce0002-35bc-c60a-648b-0b25f1f05503", "Chrome on Mac"),
        ("b5397666-4885-aa6b-cebf-e52262a439a2", "Chromium"),
        ("771b48fd-d3d4-4f74-9232-fc157ab0507a", "Edge on Mac"),
        ("08987058-cadc-4b81-b6e1-30de50dcbe96", "Windows Hello"),
        ("9ddd1817-af5a-4672-a2b9-3e3dd95000a9", "Windows Hello"),
        ("6028b017-b1d4-4c02-b4b3-afcdafc96bb2", "Windows Hello"),
        ("bada5566-a7aa-401f-bd96-45619a55120d", "1Password"),
        ("d548826e-79b4-db40-a3d8-11116f7e8349", "Bitwarden"),
        ("531126d6-e717-415c-9320-3d9aa6981239", "Dashlane"),
        ("0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6", "Keeper"),
        ("50726f74-6f6e-5061-7373-50726f746f6e", "Proton Pass"),
        ("53414d53-554e-4700-0000-000000000000", "Samsung Pass"),
        ("cb69481e-8ff7-4039-93ec-0a2729a154a8", "YubiKey"),
        ("ee882879-721c-4913-9775-3dfcce97072a", "YubiKey"),
        ("fa2b99dc-9e39-4257-8f92-4a30d23c4118", "YubiKey"),
        ("2fc0579f-8113-47ea-b116-bb5a8db9202a", "YubiKey"),
        ("c5ef55ff-ad9a-4b9f-b580-adebafe026d0", "YubiKey"),
    ];

    /// `passkeyProvider`: where a passkey lives, if its AAGUID is a known one.
    #[must_use]
    pub fn provider(aaguid: &str) -> Option<&'static str> {
        let aaguid = aaguid.to_ascii_lowercase();
        NAMES.iter().find(|(id, _)| *id == aaguid).map(|(_, n)| *n)
    }

    #[cfg(test)]
    mod tests {
        use super::NAMES;

        /// The table is the web's, entry for entry.
        #[test]
        fn names_are_the_webs() {
            let web = include_str!("../../../../../apps/web/src/lib/passkey-names.ts");
            let entries: Vec<(String, String)> = web
                .lines()
                .filter_map(|l| {
                    let l = l.trim();
                    let (id, name) = l.strip_prefix('\'')?.split_once("': '")?;
                    Some((id.to_owned(), name.strip_suffix("',")?.to_owned()))
                })
                .collect();
            assert_eq!(entries.len(), NAMES.len());
            for ((id, name), (want_id, want_name)) in NAMES.iter().zip(&entries) {
                assert_eq!((*id, *name), (want_id.as_str(), want_name.as_str()));
            }
        }
    }
}
