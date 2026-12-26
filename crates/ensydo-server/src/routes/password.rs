//! routes/auth.ts, the password and the address once signed up: the reset link (`/forgot`,
//! `/reset/check`, `/reset`), a change of password, the same password on stronger parameters,
//! checking it (`/verify`), and the address: a code to prove one, the change to it, and
//! confirming the one the account has.

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use ensydo_kernel::keys::{LOGIN_KDF, acceptable_login_kdf, login_slot_kdf, same_kdf};
use ensydo_types::keys::{KdfParams, PutKeys, RecoverySlot, UnlockSlot};
use http::{HeaderMap, StatusCode};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::auth::present;
use super::schema;
use crate::accounts::{self, DeleteOptions, Restart};
use crate::auth;
use crate::config::{discovery_on, proves_emails};
use crate::email_codes::{self, CodeCheck, CodePurpose};
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, JsonBody, cookies, no_content};
use crate::limits::SharedLimiter;
use crate::logins::{self, MoveRefused, NewLogin};
use crate::mail;
use crate::passwords::{self, ARGON2_SLOTS, LoginCheck, LoginThrottle, MIN_PASSWORD_LENGTH};

const HOUR_MS: i64 = 60 * 60_000;
/// `DEFAULT_LIMITS.authMails` (quotas.ts)
const DEFAULT_AUTH_MAILS: u64 = 300;

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn busy() -> ApiError {
    refused(StatusCode::TOO_MANY_REQUESTS, "busy")
}

fn too_many() -> ApiError {
    refused(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts")
}

fn invalid_request() -> ApiError {
    refused(StatusCode::BAD_REQUEST, "invalid_request")
}

fn limiter(state: &AppRef, name: &str, max: i32) -> SharedLimiter {
    SharedLimiter::new(state.counter.clone(), name, max, HOUR_MS)
}

fn auth_mails(state: &AppRef) -> SharedLimiter {
    let max = state
        .config
        .auth_mails_per_hour
        .unwrap_or(DEFAULT_AUTH_MAILS);
    limiter(state, "auth-mail", i32::try_from(max).unwrap_or(i32::MAX))
}

/// Whether the server-wide cap on auth mails is used up; counts nothing.
async fn auth_mails_used(state: &AppRef) -> Result<bool, ApiError> {
    let used = auth_mails(state).used("all").await?;
    if used {
        tracing::warn!("the hourly cap on auth mails is reached: answering too_many_attempts");
    }
    Ok(used)
}

/// `takeAuthMail`: one from the server-wide cap on auth mails.
async fn take_auth_mail(state: &AppRef) -> Result<bool, ApiError> {
    if auth_mails(state).take("all", 1).await? {
        return Ok(true);
    }
    tracing::warn!("the hourly cap on auth mails is reached: a mail isn't sent");
    Ok(false)
}

fn code_refused(check: CodeCheck) -> ApiError {
    refused(
        StatusCode::BAD_REQUEST,
        if check == CodeCheck::Expired {
            "expired_code"
        } else {
            "wrong_code"
        },
    )
}

/// `NewPasswordSchema`: 8–1024 characters.
fn new_password(value: &str) -> Result<(), ApiError> {
    if (MIN_PASSWORD_LENGTH..=1024).contains(&schema::js_len(value)) {
        Ok(())
    } else {
        Err(ApiError::Invalid("password: Invalid length".into()))
    }
}

/// `LoginKdfSchema`.
fn login_kdf(kdf: Option<&KdfParams>) -> Result<(), ApiError> {
    if kdf.is_some_and(|k| !acceptable_login_kdf(k)) {
        return Err(ApiError::Invalid("kdf: Invalid input".into()));
    }
    Ok(())
}

fn keys_of(keys: Option<&Value>) -> Result<Option<PutKeys>, ApiError> {
    keys.map(|k| schema::put_keys(k, "keys")).transpose()
}

/// `slotFits`: a login slot sent with a password's new keys says what they were derived with.
fn slot_fits(keys: Option<&PutKeys>, kdf: Option<&KdfParams>) -> bool {
    match keys.map(|k| &k.blob.passphrase) {
        Some(UnlockSlot::Login(slot)) => same_kdf(&login_slot_kdf(slot), kdf.unwrap_or(&LOGIN_KDF)),
        _ => true,
    }
}

/// The web app gets the session as a cookie, the apps its token: `sessionAnswer`.
fn session_answer(
    state: &AppRef,
    client: &ClientInfo,
    token: String,
    app: bool,
) -> (HeaderMap, Map<String, Value>) {
    let mut headers = HeaderMap::new();
    let mut answer = Map::new();
    if app {
        answer.insert("token".into(), Value::String(token));
    } else {
        cookies::set(&mut headers, client, &token, state.secure);
    }
    (headers, answer)
}

/// The account's hash (`no_password` without one).
async fn hash_of(state: &AppRef, user_id: Uuid) -> Result<String, ApiError> {
    let db = state.pool.get().await?;
    logins::password_hash(&**db, user_id)
        .await?
        .ok_or_else(|| refused(StatusCode::BAD_REQUEST, "no_password"))
}

/// The password itself proves it's them (`current`, and `old` from todo's labels), on the
/// password change's throttle (`change:<id>` of `login`); no connection is held across argon2.
async fn prove(
    state: &AppRef,
    user_id: Uuid,
    hash: &str,
    current: &str,
    old: Option<&str>,
) -> Result<LoginCheck, ApiError> {
    let throttle = LoginThrottle::new(state.counter.clone(), "login");
    let key = format!("change:{user_id}");
    if !throttle.take(&key).await? {
        return Err(too_many());
    }
    let Some(check) = passwords::verify_login_in(&ARGON2_SLOTS, hash, current, old).await else {
        throttle.refund(&key).await?;
        return Err(busy());
    };
    let check = check?;
    if check == LoginCheck::Wrong {
        return Err(refused(StatusCode::UNAUTHORIZED, "invalid_credentials"));
    }
    throttle.succeed(&key).await?;
    Ok(check)
}

async fn hash_new(password: &str) -> Result<String, ApiError> {
    passwords::hash_in(&ARGON2_SLOTS, password)
        .await
        .ok_or_else(busy)?
}

fn old_of(value: Option<&String>, what: &str) -> Result<(), ApiError> {
    value.map_or(Ok(()), |v| schema::at_most(v, 1024, what))
}

#[derive(Deserialize)]
pub(super) struct ForgotBody {
    email: String,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
}

/// POST /api/auth/password/forgot: mails a reset link. The same answer whether the address has
/// an account; the mail goes after it.
pub(super) async fn forgot(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<ForgotBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let locale = schema::locale(body.locale.as_deref())?
        .unwrap_or("en")
        .to_owned();
    let Some(mail) = state.mail.clone() else {
        return Err(refused(StatusCode::NOT_FOUND, "unavailable"));
    };
    if let Some(ip) = &client.ip
        && !limiter(&state, "signup-ip", 20).take(ip, 1).await?
    {
        return Err(too_many());
    }
    // The server-wide cap is only looked at here, for every address alike; it counts the mails
    // that go out, after the answer.
    if !limiter(&state, "reset-mail", 3).take(&email, 1).await? || auth_mails_used(&state).await? {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let token = logins::create_password_reset(&**db, &state.data_key, &email).await?;
    drop(db);
    if let Some(token) = token {
        tokio::spawn(async move {
            match take_auth_mail(&state).await {
                Ok(true) => {}
                Ok(false) => return,
                Err(err) => {
                    tracing::warn!("counting a reset email failed: {err}");
                    return;
                }
            }
            let app_url = &state.config.app_url;
            if let Err(err) =
                mail::send_password_reset(&mail, app_url, &email, &token, &locale).await
            {
                tracing::warn!("reset email failed: {err}");
            }
        });
    }
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct ResetTokenBody {
    token: String,
    email: String,
}

/// `ResetTokenSchema`: the token (32–128 characters) and the address, lower-cased.
fn reset_token(token: &str, email: &str) -> Result<String, ApiError> {
    if !(32..=128).contains(&schema::js_len(token)) {
        return Err(ApiError::Invalid("token: Invalid length".into()));
    }
    schema::email(email)
}

/// A reset's account: its key blob's recovery slot and rev (never the login slot), the sharing
/// public key and how many passkeys unlock: `resetCheck`.
struct ResetCheck {
    keys: Option<(RecoverySlot, Value, i32)>,
    public_key: Option<String>,
    passkeys: i32,
    two_step: bool,
}

impl ResetCheck {
    fn json(&self) -> Value {
        let mut out = Map::new();
        match &self.keys {
            None => {
                out.insert("keys".into(), Value::Null);
            }
            Some((_, recovery, rev)) => {
                out.insert("keys".into(), json!({ "recovery": recovery, "rev": rev }));
                out.insert("publicKey".into(), json!(self.public_key));
                out.insert("passkeys".into(), json!(self.passkeys));
            }
        }
        if self.two_step {
            out.insert("twoStep".into(), Value::Bool(true));
        }
        Value::Object(out)
    }
}

async fn reset_check(db: &impl GenericClient, user_id: Uuid) -> Result<ResetCheck, ApiError> {
    let row = db
        .query_opt(
            "select (b.blob->'recovery')::text as recovery, b.rev, k.public_key from key_blobs b
             left join user_keys k on k.user_id = b.user_id where b.user_id = $1",
            &[&user_id],
        )
        .await?;
    let two_step = crate::two_step::is_on(db, user_id).await?;
    let Some(row) = row else {
        return Ok(ResetCheck {
            keys: None,
            public_key: None,
            passkeys: 0,
            two_step,
        });
    };
    let text: String = row.try_get("recovery")?;
    let recovery: Value = serde_json::from_str(&text)
        .map_err(|err| ApiError::Internal(format!("stored recovery slot: {err}")))?;
    let slot: RecoverySlot = serde_json::from_value(recovery.clone())
        .map_err(|err| ApiError::Internal(format!("stored recovery slot: {err}")))?;
    let count = db
        .query_one(
            "select count(*)::int as n from passkeys where user_id = $1 and wrapped_key is not null",
            &[&user_id],
        )
        .await?;
    Ok(ResetCheck {
        keys: Some((slot, recovery, row.try_get("rev")?)),
        public_key: row.try_get("public_key")?,
        passkeys: count.try_get("n")?,
        two_step,
    })
}

/// POST /api/auth/password/reset/check: what a reset link's page needs before the new password.
/// The token stays.
pub(super) async fn check(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<ResetTokenBody>,
) -> Result<Response, ApiError> {
    let email = reset_token(&body.token, &body.email)?;
    if let Some(ip) = &client.ip
        && !limiter(&state, "reset-peek", 30).take(ip, 1).await?
    {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let Some(user_id) =
        logins::peek_password_reset(&**db, &state.data_key, &body.token, &email).await?
    else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_token"));
    };
    Ok(Json(reset_check(&**db, user_id).await?.json()).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ResetBody {
    token: String,
    email: String,
    password: String,
    #[serde(default, deserialize_with = "present")]
    kdf: Option<KdfParams>,
    #[serde(default, deserialize_with = "present")]
    keys: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    code: Option<String>,
    #[serde(default, deserialize_with = "present")]
    start_over: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    passkey: Option<String>,
    #[serde(default, deserialize_with = "present")]
    app: Option<bool>,
}

/// POST /api/auth/password/reset: a new password with a reset link's token, signed in. Ends
/// every session and revokes API keys, agents' sessions and passkeys but the one that opened
/// the data. An account with data sends its master key wrapped with the new password, or starts
/// over: its data is deleted and the login carries on in a new, empty account.
pub(super) async fn reset(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<ResetBody>,
) -> Result<Response, ApiError> {
    let email = reset_token(&body.token, &body.email)?;
    new_password(&body.password)?;
    login_kdf(body.kdf.as_ref())?;
    let keys = keys_of(body.keys.as_ref())?;
    if let Some(code) = &body.code {
        super::two_step::code(code)?;
    }
    let start_over = match &body.start_over {
        None => false,
        Some(Value::Bool(true)) => true,
        Some(_) => return Err(ApiError::Invalid("startOver: Invalid type".into())),
    };
    if let Some(passkey) = &body.passkey {
        schema::at_most(passkey, 1024, "passkey")?;
    }
    if (keys.is_some() && start_over) || !slot_fits(keys.as_ref(), body.kdf.as_ref()) {
        return Err(invalid_request());
    }
    let db = state.pool.get().await?;
    let Some(peeked) =
        logins::peek_password_reset(&**db, &state.data_key, &body.token, &email).await?
    else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_token"));
    };
    let stored = reset_check(&**db, peeked).await?;
    // No connection is held while a limit is counted (the counter takes its own) or argon2 runs.
    drop(db);
    // Refused before the token is used up, so the page can still ask.
    match (&stored.keys, &keys) {
        (Some(_), None) if !start_over => {
            return Err(refused(StatusCode::BAD_REQUEST, "keys_required"));
        }
        (None, Some(_)) => return Err(refused(StatusCode::CONFLICT, "keys_changed")),
        // The recovery slot comes back unchanged: a new one would let whoever has the link
        // alone destroy the recovery key's copy.
        (Some((slot, _, _)), Some(keys)) if keys.blob.recovery != *slot => {
            return Err(invalid_request());
        }
        _ => {}
    }
    if stored.two_step {
        let Some(code) = &body.code else {
            return Err(refused(StatusCode::BAD_REQUEST, "code_required"));
        };
        // Counted apart from sign-in's, so that one's limit leaves the reset open.
        let failures = LoginThrottle::new(state.counter.clone(), "two-step-reset");
        let key = peeked.to_string();
        if !failures.take(&key).await? {
            return Err(too_many());
        }
        let now = crate::two_step::now_ms();
        let used = {
            let db = state.pool.get().await?;
            crate::two_step::check_code(&**db, &state.data_key, peeked, code, now).await?
        };
        if used.is_none() {
            return Err(refused(StatusCode::BAD_REQUEST, "wrong_code"));
        }
        failures.succeed(&key).await?;
    }
    // The token is used up only once there's a slot to hash the new password in.
    let hash = hash_new(&body.password).await?;
    let mut db = state.pool.get().await?;
    // Read before the token is taken, which checks the address: a new address has a new hash.
    let old_hash = logins::password_hash(&**db, peeked).await?;
    let Some(mut user_id) =
        logins::take_password_reset(&**db, &state.data_key, &body.token, &email).await?
    else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_token"));
    };
    let revoked = if start_over && stored.keys.is_some() {
        // Starting over: the data goes, the login stays with the new password (deleteAccount's
        // restart), and the account carries on under a new id.
        drop(db);
        let restart = Restart {
            hash,
            old_hash,
            kdf: body.kdf,
        };
        let options = DeleteOptions {
            choose_all: false,
            restart: Some(restart),
        };
        let deleted = match accounts::delete_account(&state, user_id, &[], &options).await? {
            Ok(deleted) => deleted,
            Err(refused_with) => return Err(refused(StatusCode::CONFLICT, refused_with.code())),
        };
        super::changes::notify_by(&state, &deleted.notify, None, Some(user_id));
        user_id = deleted
            .restarted_as
            .ok_or_else(|| ApiError::Internal("a restart without a new account".into()))?;
        db = state.pool.get().await?;
        logins::Revoked::default()
    } else {
        if !logins::set_password(
            &mut db,
            user_id,
            old_hash.as_deref(),
            &hash,
            body.kdf.as_ref(),
            None,
            keys.as_ref(),
        )
        .await?
        {
            // Another device changed the keys since the page asked: the link is used up.
            return Err(refused(StatusCode::CONFLICT, "keys_changed"));
        }
        let keep = keys.as_ref().and(body.passkey.as_deref());
        logins::revoke_ways_in(&**db, user_id, keep).await?
    };
    // The link came by email, so the address is theirs.
    logins::mark_email_verified(&**db, user_id).await?;
    let token = auth::create_session(
        &**db,
        user_id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    let (headers, mut answer) = session_answer(&state, &client, token, body.app == Some(true));
    if revoked.any() {
        answer.insert("revoked".into(), json!(revoked));
    }
    Ok((StatusCode::OK, headers, Json(Value::Object(answer))).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ChangeBody {
    current: String,
    #[serde(default, deserialize_with = "present")]
    old_current: Option<String>,
    password: String,
    #[serde(default, deserialize_with = "present")]
    kdf: Option<KdfParams>,
    #[serde(default, deserialize_with = "present")]
    keys: Option<Value>,
}

/// POST /api/auth/password/change: ends the user's other sessions, so whoever knew the old
/// password is out.
pub(super) async fn change(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<ChangeBody>,
) -> Result<Response, ApiError> {
    schema::at_most(&body.current, 1024, "current")?;
    old_of(body.old_current.as_ref(), "oldCurrent")?;
    new_password(&body.password)?;
    login_kdf(body.kdf.as_ref())?;
    let keys = keys_of(body.keys.as_ref())?;
    if !slot_fits(keys.as_ref(), body.kdf.as_ref()) {
        return Err(invalid_request());
    }
    let session = &caller.session;
    let hash = hash_of(&state, session.user.id).await?;
    prove(
        &state,
        session.user.id,
        &hash,
        &body.current,
        body.old_current.as_deref(),
    )
    .await?;
    let new = hash_new(&body.password).await?;
    let mut db = state.pool.get().await?;
    let saved = logins::set_password(
        &mut db,
        session.user.id,
        Some(&hash),
        &new,
        body.kdf.as_ref(),
        Some(session.id),
        keys.as_ref(),
    )
    .await?;
    if !saved {
        return Err(refused(StatusCode::CONFLICT, "conflict"));
    }
    Ok(no_content())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StrengthenBody {
    current: String,
    #[serde(default, deserialize_with = "present")]
    old_current: Option<String>,
    password: String,
    kdf: KdfParams,
    #[serde(default, deserialize_with = "present")]
    keys: Option<Value>,
}

/// POST /api/auth/password/strengthen: the same password on stronger parameters, its hash and
/// login slot together. Sessions stay.
pub(super) async fn strengthen(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<StrengthenBody>,
) -> Result<Response, ApiError> {
    schema::at_most(&body.current, 1024, "current")?;
    old_of(body.old_current.as_ref(), "oldCurrent")?;
    schema::at_most(&body.password, 1024, "password")?;
    login_kdf(Some(&body.kdf))?;
    let keys = keys_of(body.keys.as_ref())?;
    if let Some(keys) = &keys
        && (!matches!(keys.blob.passphrase, UnlockSlot::Login(_))
            || !slot_fits(Some(keys), Some(&body.kdf)))
    {
        return Err(invalid_request());
    }
    let user_id = caller.session.user.id;
    let hash = hash_of(&state, user_id).await?;
    prove(
        &state,
        user_id,
        &hash,
        &body.current,
        body.old_current.as_deref(),
    )
    .await?;
    let new = hash_new(&body.password).await?;
    let mut db = state.pool.get().await?;
    if !logins::strengthen_password(&mut db, user_id, &hash, &new, &body.kdf, keys.as_ref()).await?
    {
        return Err(refused(StatusCode::CONFLICT, "conflict"));
    }
    Ok(no_content())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct VerifyBody {
    password: String,
    #[serde(default, deserialize_with = "present")]
    old_password: Option<String>,
}

/// POST /api/auth/password/verify: checks the password without changing anything, and
/// re-authenticates the session.
pub(super) async fn verify(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<VerifyBody>,
) -> Result<Response, ApiError> {
    schema::at_most(&body.password, 1024, "password")?;
    old_of(body.old_password.as_ref(), "oldPassword")?;
    let session = &caller.session;
    // Again if the hash changed meanwhile: another device's sign-in may just have renewed it.
    for _ in 0..2 {
        let mut hash = hash_of(&state, session.user.id).await?;
        let check = prove(
            &state,
            session.user.id,
            &hash,
            &body.password,
            body.old_password.as_deref(),
        )
        .await?;
        if check == LoginCheck::Old {
            // The hash of the authKey from Ensydo's labels takes its place; best effort.
            match passwords::hash_in(&ARGON2_SLOTS, &body.password).await {
                Some(Ok(new)) => {
                    let db = state.pool.get().await?;
                    match auth::upgrade_hash(&**db, session.user.id, &hash, &new).await {
                        Ok(true) => hash = new,
                        Ok(false) => {}
                        Err(err) => tracing::warn!("upgrading a password hash failed: {err}"),
                    }
                }
                Some(Err(err)) => tracing::warn!("upgrading a password hash failed: {err}"),
                None => {}
            }
        }
        let mut db = state.pool.get().await?;
        if logins::mark_proven(&mut db, session.user.id, session.id, &hash).await? {
            return Ok(no_content());
        }
    }
    Err(refused(StatusCode::UNAUTHORIZED, "invalid_credentials"))
}

#[derive(Deserialize)]
pub(super) struct EmailCodeBody {
    purpose: String,
    #[serde(default, deserialize_with = "present")]
    email: Option<String>,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
}

/// POST /api/auth/email/code: a code to prove an address for a signed-in account: the new
/// address of an email change, or the one the account has, to confirm it.
pub(super) async fn email_code(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<EmailCodeBody>,
) -> Result<Response, ApiError> {
    let purpose = match body.purpose.as_str() {
        "change" => CodePurpose::Change,
        "confirm" => CodePurpose::Confirm,
        _ => return Err(ApiError::Invalid("purpose: Invalid option".into())),
    };
    let new = body.email.as_deref().map(schema::email).transpose()?;
    let locale = schema::locale(body.locale.as_deref())?
        .unwrap_or("en")
        .to_owned();
    let Some(mail) = state.mail.clone().filter(|_| proves_emails(&state.config)) else {
        return Err(refused(StatusCode::NOT_FOUND, "no_mail"));
    };
    let user = &caller.session.user;
    let own = user.email.as_deref().map(str::to_lowercase);
    let email = match purpose {
        CodePurpose::Change => new,
        _ => own.clone(),
    };
    let Some(email) = email else {
        return Err(refused(StatusCode::BAD_REQUEST, "no_email"));
    };
    let db = state.pool.get().await?;
    if purpose == CodePurpose::Confirm {
        let row = db
            .query_opt(
                "select email_verified from users where id = $1",
                &[&user.id],
            )
            .await?;
        if row.is_some_and(|r| r.get::<_, bool>("email_verified")) {
            return Err(refused(StatusCode::CONFLICT, "already_verified"));
        }
    }
    if purpose == CodePurpose::Change && !user.has_password {
        return Err(refused(StatusCode::BAD_REQUEST, "no_password"));
    }
    if purpose == CodePurpose::Change && own.as_deref() == Some(email.as_str()) {
        return Err(refused(StatusCode::BAD_REQUEST, "same_email"));
    }
    drop(db);
    // The limits first: the answer below says whether the address has a password account.
    let limit = if purpose == CodePurpose::Confirm {
        limiter(&state, "confirm-mail", 3)
    } else {
        limiter(&state, "code-mail", 5)
    };
    if !limit.take(&format!("user:{}", user.id), 1).await? || !limit.take(&email, 1).await? {
        return Err(too_many());
    }
    let mut db = state.pool.get().await?;
    if purpose != CodePurpose::Confirm
        && let Some(taken) = auth::find_password_user(&**db, &state.data_key, &email).await?
        && taken.id != user.id
    {
        return Err(refused(StatusCode::CONFLICT, "email_taken"));
    }
    let code =
        email_codes::create_email_code_tx(&mut db, &state.data_key, purpose, &email, Some(user.id))
            .await?;
    tokio::spawn(async move {
        let app_url = &state.config.app_url;
        if let Err(err) =
            mail::send_email_code(&mail, app_url, &email, &code, purpose, &locale).await
        {
            tracing::warn!("code email failed: {err}");
        }
    });
    Ok(no_content())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct EmailChangeBody {
    email: String,
    current: String,
    #[serde(default, deserialize_with = "present")]
    old_current: Option<String>,
    #[serde(default, deserialize_with = "present")]
    code: Option<String>,
    password: String,
    #[serde(default, deserialize_with = "present")]
    kdf: Option<KdfParams>,
    #[serde(default, deserialize_with = "present")]
    keys: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
}

/// POST /api/auth/email/change: a password account's new address, with the password itself and
/// the code mailed to the new address. `password` and `keys` are the login derived from the new
/// address. A confirmed old address hears of it.
pub(super) async fn email_change(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<EmailChangeBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    schema::at_most(&body.current, 1024, "current")?;
    old_of(body.old_current.as_ref(), "oldCurrent")?;
    if let Some(code) = &body.code {
        schema::at_most(code, 16, "code")?;
    }
    new_password(&body.password)?;
    login_kdf(body.kdf.as_ref())?;
    let keys = keys_of(body.keys.as_ref())?;
    let locale = schema::locale(body.locale.as_deref())?
        .unwrap_or("en")
        .to_owned();
    if !slot_fits(keys.as_ref(), body.kdf.as_ref()) {
        return Err(invalid_request());
    }
    let session = &caller.session;
    let user = &session.user;
    let hash = hash_of(&state, user.id).await?;
    if user.email.as_deref().map(str::to_lowercase).as_deref() == Some(email.as_str()) {
        return Err(refused(StatusCode::BAD_REQUEST, "same_email"));
    }
    let proves = state.mail.is_some() && proves_emails(&state.config);
    if proves && body.code.is_none() {
        return Err(refused(StatusCode::BAD_REQUEST, "code_required"));
    }
    prove(
        &state,
        user.id,
        &hash,
        &body.current,
        body.old_current.as_deref(),
    )
    .await?;
    // After the password, so a typo there doesn't use up a try of the code.
    if let Some(code) = body.code.as_deref().filter(|_| proves) {
        let db = state.pool.get().await?;
        let check = email_codes::check_email_code(
            &**db,
            &state.data_key,
            CodePurpose::Change,
            &email,
            Some(user.id),
            code,
            false,
        )
        .await?;
        if check != CodeCheck::Ok {
            return Err(code_refused(check));
        }
    }
    let password_hash = hash_new(&body.password).await?;
    let mut db = state.pool.get().await?;
    let was_verified = db
        .query_opt(
            "select email_verified from users where id = $1",
            &[&user.id],
        )
        .await?
        .is_some_and(|r| r.get::<_, bool>("email_verified"));
    let login = NewLogin {
        password_hash: &password_hash,
        kdf: body.kdf.as_ref(),
        keys: keys.as_ref(),
        code: body.code.as_deref().filter(|_| proves),
    };
    if let Err(why) = logins::replace_email(
        &mut db,
        &state.data_key,
        user.id,
        &email,
        login,
        true,
        session.id,
    )
    .await?
    {
        return Err(match why {
            MoveRefused::ExpiredCode => code_refused(CodeCheck::Expired),
            _ => refused(StatusCode::CONFLICT, why.code()),
        });
    }
    // Only a confirmed old address hears of it: an unconfirmed one may be a typo, someone else's.
    if let (Some(mail), Some(old), true) = (state.mail.clone(), user.email.clone(), was_verified) {
        let state = state.clone();
        tokio::spawn(async move {
            let app_url = &state.config.app_url;
            if let Err(err) = mail::send_email_changed(&mail, app_url, &old, &email, &locale).await
            {
                tracing::warn!("email changed notice failed: {err}");
            }
        });
    }
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct ConfirmBody {
    code: String,
}

/// POST /api/auth/email/confirm: confirms the account's address with the code mailed to it.
/// The inviters of pending shares to it hear of it: their devices send the invitation now.
pub(super) async fn email_confirm(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<ConfirmBody>,
) -> Result<Response, ApiError> {
    schema::at_most(&body.code, 16, "code")?;
    let user = &caller.session.user;
    let Some(email) = user.email.as_deref().map(str::to_lowercase) else {
        return Err(refused(StatusCode::BAD_REQUEST, "no_email"));
    };
    let db = state.pool.get().await?;
    let check = email_codes::check_email_code(
        &**db,
        &state.data_key,
        CodePurpose::Confirm,
        &email,
        Some(user.id),
        &body.code,
        true,
    )
    .await?;
    if check != CodeCheck::Ok {
        return Err(code_refused(check));
    }
    // The address it was mailed to, still the account's (it may have changed since).
    let n = db
        .execute(
            "update users set email_verified = true where id = $1 and email_hmac = $2",
            &[&user.id, &state.data_key.email_lookup(&email)?],
        )
        .await?;
    if n == 0 {
        return Err(refused(StatusCode::BAD_REQUEST, "expired_code"));
    }
    // Whoever invited this address to a list (pending shares): their apps send it now.
    let inviters =
        super::sharing::pending_inviters(&**db, user.id, discovery_on(&state.config)).await?;
    super::changes::notify(&state, &inviters, None).await;
    Ok(no_content())
}

/// This module's routes, added by [`super::auth::add`].
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route_with_limit("POST /api/auth/password/forgot", 4096, forgot)?
        .route_with_limit("POST /api/auth/password/reset/check", 4096, check)?
        .route_with_limit("POST /api/auth/password/reset", 24 * 1024, reset)?
        .route_with_limit("POST /api/auth/password/change", 24 * 1024, change)?
        .route_with_limit("POST /api/auth/password/strengthen", 24 * 1024, strengthen)?
        .route_with_limit("POST /api/auth/password/verify", 4096, verify)?
        .route_with_limit("POST /api/auth/email/code", 4096, email_code)?
        .route_with_limit("POST /api/auth/email/change", 24 * 1024, email_change)?
        .route_with_limit("POST /api/auth/email/confirm", 1024, email_confirm)
}
