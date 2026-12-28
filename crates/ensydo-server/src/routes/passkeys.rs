//! routes/passkeys.ts: passkeys on the app's own domain (WebAuthn, `crate::webauthn`): sign-in
//! without a password, and, where the authenticator has the PRF extension, unlocking too
//! (docs/architecture.md, "Passkeys"). Every ceremony requires user verification: PRF
//! (hmac-secret) gives different outputs with and without it, so mixing them would make a
//! passkey's unlock key unreliable.

use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use base64ct::{Base64UrlUnpadded, Encoding};
use http::{HeaderMap, StatusCode};
use serde_json::{Map, Value, json};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::auth::{ANDROID_PACKAGE, NATIVE_ANDROID_PACKAGE, sign_in_added};
use crate::auth;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, JsonBody, cookies, no_content};
use crate::limits::SharedLimiter;
use crate::logins;
use crate::mail::Added;
use crate::passkeys::{self, NewPasskey, PasskeyInfo};
use crate::passwords::LoginThrottle;
use crate::webauthn::{self, Expected, Known};

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn too_many() -> ApiError {
    refused(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts")
}

fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

/// The ceremony's limits: failed passkey checks per address, and challenges per address (each is
/// a row in `handshakes` for 5 minutes, which one client shouldn't pile up).
struct Limits {
    failures: LoginThrottle,
    options: SharedLimiter,
}

impl Limits {
    fn of(state: &AppRef) -> Self {
        Self {
            failures: LoginThrottle::with(
                state.counter.clone(),
                "passkey-failure",
                30,
                15 * 60_000,
            ),
            options: SharedLimiter::new(state.counter.clone(), "passkey-options", 30, 60_000),
        }
    }
}

fn ip(client: &ClientInfo) -> &str {
    client.ip.as_deref().unwrap_or("unknown")
}

/// The passkeys' RP ID: `PASSKEY_RP_ID`, else the app's host.
fn rp_id(state: &AppRef) -> String {
    let config = &state.config;
    config
        .passkey_rp_id
        .clone()
        .or_else(|| config.app_url.host_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Where a ceremony may come from: the app, `PASSKEY_ORIGINS`, and the Android app signed with
/// one of `ANDROID_CERT_FINGERPRINTS` (config.ts `apkOrigin`).
fn origins(state: &AppRef) -> Vec<String> {
    let config = &state.config;
    let mut origins = vec![config.app_url.origin().ascii_serialization()];
    origins.extend(config.passkey_origins.iter().cloned());
    origins.extend(config.android_cert_fingerprints.iter().map(|f| {
        let hex: Vec<u8> = f.bytes().filter(|&c| c != b':').collect();
        // Node's `Buffer.from(hex, 'hex')`: stops at the first pair that isn't hex.
        let bytes: Vec<u8> = hex
            .as_chunks::<2>()
            .0
            .iter()
            .map_while(|pair| {
                std::str::from_utf8(pair)
                    .ok()
                    .and_then(|p| u8::from_str_radix(p, 16).ok())
            })
            .collect();
        format!(
            "android:apk-key-hash:{}",
            Base64UrlUnpadded::encode_string(&bytes)
        )
    }));
    origins
}

fn url_safe(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `IdSchema`: a credential ID, base64url.
fn id(value: &str, what: &str) -> Result<(), ApiError> {
    if url_safe(value, 1, 1400) {
        Ok(())
    } else {
        Err(ApiError::Invalid(format!("{what}: Invalid format")))
    }
}

/// `FlowSchema`
fn flow(value: Option<&Value>) -> Result<String, ApiError> {
    match value.and_then(Value::as_str) {
        Some(f) if url_safe(f, 24, 24) => Ok(f.to_owned()),
        Some(_) => Err(ApiError::Invalid("flow: Invalid format".into())),
        None => Err(ApiError::Invalid("flow: Invalid type".into())),
    }
}

/// `CredentialSchema`: a credential as @simplewebauthn/browser serialises it; the checks of
/// `crate::webauthn` read the rest. Returns its ID.
fn credential(value: Option<&Value>) -> Result<(&Value, String), ApiError> {
    let invalid = |what: &str| ApiError::Invalid(format!("credential{what}: Invalid type"));
    let Some(value @ Value::Object(c)) = value else {
        return Err(invalid(""));
    };
    let cred_id = c
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid(".id"))?;
    id(cred_id, "credential.id")?;
    let raw_id = c
        .get("rawId")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid(".rawId"))?;
    id(raw_id, "credential.rawId")?;
    if c.get("type").and_then(Value::as_str) != Some("public-key") {
        return Err(invalid(".type"));
    }
    let response = c
        .get("response")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid(".response"))?;
    if !response.get("clientDataJSON").is_some_and(Value::is_string) {
        return Err(invalid(".response.clientDataJSON"));
    }
    if !c
        .get("clientExtensionResults")
        .is_some_and(Value::is_object)
    {
        return Err(invalid(".clientExtensionResults"));
    }
    Ok((value, cred_id.to_owned()))
}

/// `PasskeySlotSchema` (protocol.ts): `{ nonce, ciphertext, labels? }`, other keys dropped.
fn slot(value: &Value, what: &str) -> Result<Value, ApiError> {
    let Value::Object(slot) = value else {
        return Err(ApiError::Invalid(format!("{what}: Invalid type")));
    };
    let mut out = Map::new();
    for (name, max) in [("nonce", 256), ("ciphertext", 1024)] {
        let Some(text) = slot.get(name).and_then(Value::as_str) else {
            return Err(ApiError::Invalid(format!("{what}.{name}: Invalid type")));
        };
        if super::schema::js_len(text) > max {
            return Err(ApiError::Invalid(format!("{what}.{name}: Invalid length")));
        }
        if !super::checks::base64(text) {
            return Err(ApiError::Invalid(format!("{what}.{name}: Invalid Base64")));
        }
        out.insert(name.into(), Value::String(text.to_owned()));
    }
    match slot.get("labels") {
        None => {}
        Some(labels) if labels == &json!(2) => {
            out.insert("labels".into(), json!(2));
        }
        Some(_) => return Err(ApiError::Invalid(format!("{what}.labels: Invalid type"))),
    }
    Ok(Value::Object(out))
}

fn object(body: &Value) -> Result<&Map<String, Value>, ApiError> {
    body.as_object()
        .ok_or_else(|| ApiError::Invalid("Invalid type: Expected Object".into()))
}

fn known(list: &[passkeys::StoredPasskey]) -> Vec<Known<'_>> {
    list.iter()
        .map(|p| Known {
            id: &p.info.id,
            transports: &p.info.transports,
        })
        .collect()
}

fn options_answer(flow: &str, options: &Value) -> Json<Value> {
    Json(json!({ "flow": flow, "options": options }))
}

/// GET /api/assetlinks.json: Digital Asset Links, read by Android at
/// /.well-known/assetlinks.json: the app may use this domain's passkeys (Credential Manager), and
/// open its links (another device's QR code opens the app). The native app (its own package,
/// signed with the same keys) gets the passkeys only, so the domain's links keep opening the app
/// they open today on a phone with both.
pub(super) async fn assetlinks(State(state): State<AppRef>) -> Json<Value> {
    let prints = &state.config.android_cert_fingerprints;
    if prints.is_empty() {
        return Json(json!([]));
    }
    Json(json!([
        {
            "relation": [
                "delegate_permission/common.get_login_creds",
                "delegate_permission/common.handle_all_urls",
            ],
            "target": {
                "namespace": "android_app",
                "package_name": ANDROID_PACKAGE,
                "sha256_cert_fingerprints": prints,
            },
        },
        {
            "relation": ["delegate_permission/common.get_login_creds"],
            "target": {
                "namespace": "android_app",
                "package_name": NATIVE_ANDROID_PACKAGE,
                "sha256_cert_fingerprints": prints,
            },
        },
    ]))
}

/// GET /api/passkeys
pub(super) async fn list(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Vec<PasskeyInfo>>, ApiError> {
    let db = state.pool.get().await?;
    let list = passkeys::list(&**db, caller.session.user.id).await?;
    Ok(Json(list.into_iter().map(|p| p.info).collect()))
}

/// POST /api/passkeys/options: registration, step 1. A new passkey signs in for good, so the
/// session must have proven its user just now (the `recent` gate).
pub(super) async fn register_options(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let user = &caller.session.user;
    let db = state.pool.get().await?;
    let existing = passkeys::list(&**db, user.id).await?;
    let challenge = webauthn::challenge();
    let options = webauthn::registration_options(
        &challenge,
        &rp_id(&state),
        user.id,
        user.email.as_deref(),
        &known(&existing),
    );
    let flow = passkeys::start_challenge(&**db, &challenge, Some(user.id)).await?;
    Ok(options_answer(&flow, &options))
}

/// POST /api/passkeys: registration, step 2: the authenticator's answer, and the master key
/// wrapped with its PRF output if it gave one already (otherwise PUT /passkeys/:id/key follows).
pub(super) async fn register(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    let body = object(&body)?;
    let flow = flow(body.get("flow"))?;
    let (credential, _) = credential(body.get("credential"))?;
    let key = match body.get("key") {
        None | Some(Value::Null) => None,
        Some(k) => Some(slot(k, "key")?),
    };
    let user_id = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let Some(challenge) = passkeys::take_challenge(&**db, &flow, Some(user_id)).await? else {
        return Err(refused(StatusCode::BAD_REQUEST, "expired"));
    };
    let origins = origins(&state);
    let rp_id = rp_id(&state);
    let expect = Expected {
        challenge: &challenge,
        origins: &origins,
        rp_id: &rp_id,
    };
    let registered = match webauthn::verify_registration(credential, &expect) {
        Ok(r) => r,
        Err(why) => {
            tracing::warn!("passkey registration failed: {why}");
            return Err(refused(StatusCode::BAD_REQUEST, "invalid"));
        }
    };
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    logins::hold_session(&tx, user_id, caller.session.id).await?;
    let added = passkeys::add(
        &tx,
        &NewPasskey {
            id: &registered.id,
            user_id,
            public_key: &registered.public_key,
            counter: registered.counter,
            transports: &registered.transports,
            aaguid: &registered.aaguid,
            backed_up: registered.backed_up,
            key: key.as_ref(),
        },
    )
    .await?;
    if !added {
        return Err(refused(StatusCode::CONFLICT, "conflict"));
    }
    tx.commit().await?;
    sign_in_added(
        &state,
        user_id,
        Added::Passkey,
        client.user_agent.as_deref(),
    );
    let stored = passkeys::find(&**db, &registered.id)
        .await?
        .ok_or_else(|| ApiError::Internal("the new passkey is gone".into()))?;
    Ok((StatusCode::CREATED, Json(stored.info)).into_response())
}

/// PUT /api/passkeys/:id/key: the master key wrapped with the passkey's PRF output (after
/// registration, or to make an older passkey unlock).
pub(super) async fn set_key(
    State(state): State<AppRef>,
    caller: Caller,
    Path(passkey): Path<String>,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    id(&passkey, "id")?;
    let body = object(&body)?;
    let key = slot(body.get("key").unwrap_or(&Value::Null), "key")?;
    let user_id = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    logins::hold_session(&tx, user_id, caller.session.id).await?;
    if passkeys::set_key(&tx, user_id, &passkey, Some(&key)).await? {
        tx.commit().await?;
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// POST /api/passkeys/:id/used: the app was unlocked with this passkey (shown as "last used").
pub(super) async fn used(
    State(state): State<AppRef>,
    caller: Caller,
    Path(passkey): Path<String>,
) -> Result<Response, ApiError> {
    id(&passkey, "id")?;
    let db = state.pool.get().await?;
    if passkeys::touch(&**db, caller.session.user.id, &passkey).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// DELETE /api/passkeys/:id
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    Path(passkey): Path<String>,
) -> Result<Response, ApiError> {
    id(&passkey, "id")?;
    let db = state.pool.get().await?;
    if passkeys::delete(&**db, caller.session.user.id, &passkey).await? {
        Ok(no_content())
    } else {
        Err(not_found())
    }
}

/// Checks a signed challenge against a stored passkey; counts a failure, or starts the count
/// over and records the use. The counter takes a database connection of its own, so the caller
/// gives its own back first.
async fn assert(
    state: &AppRef,
    limits: &Limits,
    ip: &str,
    credential: &Value,
    challenge: &str,
    passkey: &passkeys::StoredPasskey,
    what: &str,
) -> Result<(), ApiError> {
    let origins = origins(state);
    let rp_id = rp_id(state);
    let expect = Expected {
        challenge,
        origins: &origins,
        rp_id: &rp_id,
    };
    let result =
        webauthn::verify_authentication(credential, &expect, &passkey.public_key, passkey.counter);
    let asserted = match result {
        Ok(Some(a)) => a,
        Ok(None) => {
            limits.failures.fail(ip).await?;
            return Err(refused(StatusCode::UNAUTHORIZED, "invalid"));
        }
        Err(why) => {
            tracing::warn!("passkey {what} failed: {why}");
            limits.failures.fail(ip).await?;
            return Err(refused(StatusCode::UNAUTHORIZED, "invalid"));
        }
    };
    limits.failures.succeed(ip).await?;
    let db = state.pool.get().await?;
    passkeys::used(
        &**db,
        &passkey.info.id,
        asserted.new_counter,
        asserted.backed_up,
    )
    .await
}

/// POST /api/session/reauth/passkey/options: re-authentication with one of the user's own
/// passkeys (before adding a sign-in method or replacing the key blob): a challenge bound to
/// this user.
pub(super) async fn reauth_options(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
) -> Result<Json<Value>, ApiError> {
    let limits = Limits::of(&state);
    let ip = ip(&client);
    if limits.failures.blocked(ip).await? || !limits.options.take(ip, 1).await? {
        return Err(too_many());
    }
    let user_id = caller.session.user.id;
    let db = state.pool.get().await?;
    let mine = passkeys::list(&**db, user_id).await?;
    if mine.is_empty() {
        return Err(refused(StatusCode::BAD_REQUEST, "no_passkey"));
    }
    let challenge = webauthn::challenge();
    let options = webauthn::authentication_options(&challenge, &rp_id(&state), Some(&known(&mine)));
    let flow = passkeys::start_challenge(&**db, &challenge, Some(user_id)).await?;
    Ok(options_answer(&flow, &options))
}

/// POST /api/session/reauth/passkey: the signed challenge, from one of the user's passkeys; the
/// session counts as freshly signed in.
pub(super) async fn reauth(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    let body = object(&body)?;
    let flow = flow(body.get("flow"))?;
    let (credential, cred_id) = credential(body.get("credential"))?;
    let limits = Limits::of(&state);
    let ip = ip(&client);
    if limits.failures.blocked(ip).await? {
        return Err(too_many());
    }
    let user_id = caller.session.user.id;
    let db = state.pool.get().await?;
    let Some(challenge) = passkeys::take_challenge(&**db, &flow, Some(user_id)).await? else {
        return Err(refused(StatusCode::BAD_REQUEST, "expired"));
    };
    let passkey = passkeys::find(&**db, &cred_id)
        .await?
        .filter(|p| p.user_id == user_id);
    drop(db);
    let Some(passkey) = passkey else {
        limits.failures.fail(ip).await?;
        return Err(refused(StatusCode::UNAUTHORIZED, "invalid"));
    };
    assert(
        &state,
        &limits,
        ip,
        credential,
        &challenge,
        &passkey,
        "re-authentication",
    )
    .await?;
    let db = state.pool.get().await?;
    if !auth::mark_authed_by_passkey(&**db, caller.session.id).await? {
        return Err(refused(StatusCode::UNAUTHORIZED, "password_required"));
    }
    Ok(no_content())
}

/// POST /api/auth/passkey/options: sign-in, step 1: a challenge for navigator.credentials.get()
/// (discoverable: any of the user's passkeys, picked in the browser's dialog or autofill).
pub(super) async fn login_options(
    State(state): State<AppRef>,
    client: ClientInfo,
) -> Result<Json<Value>, ApiError> {
    let limits = Limits::of(&state);
    let ip = ip(&client);
    if limits.failures.blocked(ip).await? || !limits.options.take(ip, 1).await? {
        return Err(too_many());
    }
    let challenge = webauthn::challenge();
    let options = webauthn::authentication_options(&challenge, &rp_id(&state), None);
    let db = state.pool.get().await?;
    let flow = passkeys::start_challenge(&**db, &challenge, None).await?;
    Ok(options_answer(&flow, &options))
}

/// The browser may still offer a passkey whose account or entry is gone: whose it was tells an
/// orphan (registered, never stored) from a deleted account. Only counts are logged.
async fn log_unknown(db: &impl GenericClient, credential: &Value, cred_id: &str) {
    let handle = credential
        .pointer("/response/userHandle")
        .and_then(Value::as_str)
        .filter(|h| {
            h.len() == 22
                && h.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .and_then(|h| Base64UrlUnpadded::decode_vec(h).ok())
        .and_then(|b| Uuid::from_slice(&b).ok());
    let known = match handle {
        Some(user) => db
            .query_opt(
                "select count(p.id)::int as n from users u left join passkeys p on p.user_id = u.id
                 where u.id = $1 group by u.id",
                &[&user],
            )
            .await
            .ok()
            .flatten()
            .and_then(|row| row.try_get::<_, i32>("n").ok()),
        None => None,
    };
    let whose = known.map_or_else(
        || "no such user)".to_owned(),
        |n| format!("user exists with {n} passkeys)"),
    );
    tracing::warn!(
        "passkey sign-in: unknown credential (id {} chars, {whose}",
        cred_id.len()
    );
}

/// POST /api/auth/passkey: sign-in, step 2: the signed challenge. Answers with the session and
/// the passkey, whose slot the client opens with the PRF output from the same request.
pub(super) async fn login(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    let body = object(&body)?;
    let flow = flow(body.get("flow"))?;
    let (credential, cred_id) = credential(body.get("credential"))?;
    let app = match body.get("app") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(ApiError::Invalid("app: Invalid type".into())),
    };
    let limits = Limits::of(&state);
    let ip = ip(&client);
    if limits.failures.blocked(ip).await? {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let Some(challenge) = passkeys::take_challenge(&**db, &flow, None).await? else {
        return Err(refused(StatusCode::BAD_REQUEST, "expired"));
    };
    let Some(passkey) = passkeys::find(&**db, &cred_id).await? else {
        log_unknown(&**db, credential, &cred_id).await;
        drop(db);
        limits.failures.fail(ip).await?;
        return Err(refused(StatusCode::UNAUTHORIZED, "unknown_passkey"));
    };
    drop(db);
    assert(
        &state, &limits, ip, credential, &challenge, &passkey, "sign-in",
    )
    .await?;
    let mut db = state.pool.get().await?;
    // Removed meanwhile (a password reset): no session. The lock holds a removal back until the
    // session is there for the reset to end.
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    if tx
        .query_opt(
            "select 1 from passkeys where id = $1 for share",
            &[&cred_id],
        )
        .await?
        .is_none()
    {
        return Err(refused(StatusCode::UNAUTHORIZED, "unknown_passkey"));
    }
    let token = auth::create_session(
        &tx,
        passkey.user_id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    tx.commit().await?;
    // Read again: `last_used_at` is the database's now, as `used` set it.
    let info = passkeys::find(&**db, &cred_id)
        .await?
        .map_or(passkey.info, |p| p.info);
    let mut headers = HeaderMap::new();
    let mut answer = Map::new();
    if app {
        answer.insert("token".into(), Value::String(token));
    } else {
        cookies::set(&mut headers, &client, &token, state.secure);
    }
    answer.insert(
        "passkey".into(),
        serde_json::to_value(&info).unwrap_or(Value::Null),
    );
    Ok((StatusCode::OK, headers, Json(Value::Object(answer))).into_response())
}

/// This module's routes, added by [`super::auth::add`].
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/assetlinks.json", assetlinks)?
        .route("GET /api/passkeys", list)?
        .route("POST /api/passkeys/options", register_options)?
        .route_with_limit("POST /api/passkeys", 32 * 1024, register)?
        .route_with_limit("PUT /api/passkeys/:id/key", 4096, set_key)?
        .route("POST /api/passkeys/:id/used", used)?
        .route("DELETE /api/passkeys/:id", delete)?
        .route("POST /api/session/reauth/passkey/options", reauth_options)?
        .route_with_limit("POST /api/session/reauth/passkey", 32 * 1024, reauth)?
        .route("POST /api/auth/passkey/options", login_options)?
        .route_with_limit("POST /api/auth/passkey", 32 * 1024, login)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::config::{Env, load_config};

    /// Leaving one out locks everybody out who signs in there.
    #[tokio::test]
    async fn passkeys_work_on_the_web_the_other_domains_and_in_the_android_app() {
        let env: Env = [
            ("DATABASE_URL", "postgres://localhost/none"),
            ("ENSYDO_APP_URL", "https://app.test/x"),
            (
                "ENSYDO_DATA_KEY",
                "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=",
            ),
            ("ENSYDO_PASSKEY_ORIGINS", "https://old.test"),
            ("ENSYDO_ANDROID_CERT_SHA256", "AB:CD:FF"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
        let pool = crate::db::connect("postgres://localhost/none").unwrap();
        let state = crate::http::AppState::new(config, pool, "test".into(), 7).unwrap();
        assert_eq!(
            origins(&Arc::new(state)),
            [
                "https://app.test",
                "https://old.test",
                // base64url of the bytes ab cd ff, as Android sends it
                "android:apk-key-hash:q83_",
            ]
        );
    }

    /// The app reads from `labels` how the slot was sealed: without it the passkey signs in but no
    /// longer unlocks.
    #[test]
    fn a_slot_keeps_how_it_was_sealed() {
        let sent = json!({ "nonce": "AAAA", "ciphertext": "AAAA", "labels": 2, "more": 1 });
        let kept = json!({ "nonce": "AAAA", "ciphertext": "AAAA", "labels": 2 });
        assert_eq!(slot(&sent, "key").unwrap(), kept);
        let old = json!({ "nonce": "AAAA", "ciphertext": "AAAA" });
        assert_eq!(slot(&old, "key").unwrap(), old);
        let newer = json!({ "nonce": "AAAA", "ciphertext": "AAAA", "labels": 3 });
        assert!(slot(&newer, "key").is_err());
    }
}
