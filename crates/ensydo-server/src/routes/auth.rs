//! Password sign-up and login, logout: the parts of routes/auth.ts the API suite's setup signs up
//! and logs in with (`test/api/client.ts`). Invitations, the setup link and two-step sign-in
//! aren't ported yet: a request that needs one is refused rather than let through
//! (see each handler).

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use ensydo_kernel::keys::acceptable_login_kdf;
use ensydo_types::keys::KdfParams;
use http::{HeaderMap, StatusCode};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use super::schema;
use crate::auth;
use crate::config::{Signup, proves_emails};
use crate::email_codes::{self, CodeCheck, CodePurpose};
use crate::error::ApiError;
use crate::http::{AppRef, ClientInfo, JsonBody, cookies, no_content};
use crate::limits::SharedLimiter;
use crate::login_devices;
use crate::mail;
use crate::passwords::{self, ARGON2_SLOTS, LoginCheck, LoginThrottle, MIN_PASSWORD_LENGTH};

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
/// `DEFAULT_LIMITS.authMails` (quotas.ts)
const DEFAULT_AUTH_MAILS: u64 = 300;

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

/// All argon2 slots are taken (a burst of logins): try again in a moment.
fn busy() -> ApiError {
    refused(StatusCode::TOO_MANY_REQUESTS, "busy")
}

fn too_many() -> ApiError {
    refused(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts")
}

/// The rate limits of routes/auth.ts, by the same names and numbers (they share the counts with
/// the TS server on the same database).
struct Limits {
    throttle: LoginThrottle,
    ip_failures: LoginThrottle,
    email_failures: LoginThrottle,
    device_failures: LoginThrottle,
    code_mails: SharedLimiter,
    auth_mails: SharedLimiter,
    per_ip: SharedLimiter,
}

impl Limits {
    fn of(state: &AppRef) -> Self {
        let c = || state.counter.clone();
        let auth_mails = state
            .config
            .auth_mails_per_hour
            .unwrap_or(DEFAULT_AUTH_MAILS);
        Self {
            throttle: LoginThrottle::new(c(), "login"),
            ip_failures: LoginThrottle::with(c(), "login-ip", 50, 15 * MINUTE_MS),
            email_failures: LoginThrottle::with(c(), "login-email", 100, HOUR_MS),
            device_failures: LoginThrottle::with(c(), "login-device", 20, HOUR_MS),
            code_mails: SharedLimiter::new(c(), "code-mail", 5, HOUR_MS),
            auth_mails: SharedLimiter::new(
                c(),
                "auth-mail",
                i32::try_from(auth_mails).unwrap_or(i32::MAX),
                HOUR_MS,
            ),
            per_ip: SharedLimiter::new(c(), "signup-ip", 20, HOUR_MS),
        }
    }

    /// `takeAuthMail`: one from the server-wide cap; a warning when it's used up.
    async fn take_auth_mail(&self) -> Result<bool, ApiError> {
        if self.auth_mails.take("all", 1).await? {
            return Ok(true);
        }
        tracing::warn!("the hourly cap on auth mails is reached: answering too_many_attempts");
        Ok(false)
    }
}

/// Sign-up while it's off (PASSWORD_SIGNUP=invite without an invitation), or with a setup token:
/// `signup_disabled`. The setup link (setup-token.ts) isn't ported, so with SETUP_TOKEN set this
/// server takes no sign-ups at all.
fn signup_refused(state: &AppRef, invite: Option<&str>) -> bool {
    (state.config.password_signup != Signup::Open && invite.is_none())
        || state.config.setup_token.is_some()
}

/// Invitations and pending shares' sign-up links (invitations.ts, pending-shares.ts) aren't
/// ported: any `invite` is refused as one that doesn't exist.
fn invalid_invite() -> ApiError {
    refused(StatusCode::BAD_REQUEST, "invalid_invite")
}

#[derive(Deserialize)]
pub(super) struct CodeBody {
    email: String,
    locale: Option<String>,
    invite: Option<String>,
}

/// POST /api/auth/signup/code: sign-up, step 1 (nLGOWYoo). A code to the address, or (it has a
/// password account) a "you already have an account" mail, with the same answer either way.
/// 404 without email.
pub(super) async fn signup_code(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<CodeBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let locale = schema::locale(body.locale.as_deref())?.unwrap_or("en");
    if let Some(invite) = &body.invite
        && !schema::token43(invite)
    {
        return Err(ApiError::Invalid("invite: Invalid format".into()));
    }
    let Some(mail) = state.mail.clone().filter(|_| proves_emails(&state.config)) else {
        return Err(refused(StatusCode::NOT_FOUND, "no_mail"));
    };
    if signup_refused(&state, body.invite.as_deref()) {
        return Err(refused(StatusCode::FORBIDDEN, "signup_disabled"));
    }
    if body.invite.is_some() {
        return Err(invalid_invite());
    }
    let limits = Limits::of(&state);
    if let Some(ip) = &client.ip
        && !limits.per_ip.take(ip, 1).await?
    {
        return Err(too_many());
    }
    if !limits.code_mails.take(&email, 1).await? || !limits.take_auth_mail().await? {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let exists = auth::find_password_user(&**db, &state.data_key, &email)
        .await?
        .is_some();
    drop(db);
    // After the answer: how long storing a code and sending a mail take mustn't tell whether
    // the account exists. Both ways only look it up first.
    let locale = locale.to_owned();
    tokio::spawn(async move {
        let sent = async {
            if exists {
                mail::send_email_have_account(&mail, &state.config.app_url, &email, &locale)
                    .await
                    .map_err(|e| e.to_string())
            } else {
                let mut db = state.pool.get().await.map_err(|e| e.to_string())?;
                let code = email_codes::create_email_code_tx(
                    &mut db,
                    &state.data_key,
                    CodePurpose::Signup,
                    &email,
                    None,
                )
                .await
                .map_err(|e| e.to_string())?;
                mail::send_email_code(
                    &mail,
                    &state.config.app_url,
                    &email,
                    &code,
                    CodePurpose::Signup,
                    &locale,
                )
                .await
                .map_err(|e| e.to_string())
            }
        };
        if let Err(err) = sent.await {
            let what = if exists { "have-account" } else { "code" };
            tracing::warn!("{what} email failed: {err}");
        }
    });
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct CodeCheckBody {
    email: String,
    code: String,
}

/// POST /api/auth/signup/code/check: whether the code is right, before the password is asked
/// for. Leaves it for the sign-up itself (a wrong one counts a try).
pub(super) async fn signup_code_check(
    State(state): State<AppRef>,
    JsonBody(body): JsonBody<CodeCheckBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    schema::at_most(&body.code, 16, "code")?;
    let db = state.pool.get().await?;
    match email_codes::check_email_code(
        &**db,
        &state.data_key,
        CodePurpose::Signup,
        &email,
        None,
        &body.code,
        false,
    )
    .await?
    {
        CodeCheck::Ok => Ok(no_content()),
        other => Err(code_refused(other)),
    }
}

/// `{ error: `${checked}_code` }` (400)
fn code_refused(check: CodeCheck) -> ApiError {
    refused(
        StatusCode::BAD_REQUEST,
        match check {
            CodeCheck::Expired => "expired_code",
            _ => "wrong_code",
        },
    )
}

/// valibot's `v.optional`: a field may be left out, but `null` isn't a value it takes.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// The fields of `SignupSchema` (routes/auth.ts); unknown ones are dropped, as `v.object` does.
/// `oldPassword` and `device` are `v.never()`: any value, `null` too, is refused.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SignupBody {
    email: String,
    password: String,
    #[serde(default, deserialize_with = "present")]
    old_password: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    device: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    app: Option<bool>,
    #[serde(default, deserialize_with = "present")]
    kdf: Option<KdfParams>,
    #[serde(default, deserialize_with = "present")]
    locale: Option<String>,
    #[serde(default, deserialize_with = "present")]
    invite: Option<String>,
    #[serde(default, deserialize_with = "present")]
    code: Option<String>,
    /// `v.fallback`: anything that isn't a valid campaign is dropped.
    #[serde(rename = "ref")]
    signup_ref: Option<Value>,
}

/// The fields of `PasswordLoginSchema`; unknown ones (a sign-up's `kdf`, say) are dropped.
/// `oldPassword` and `device` are checked by hand, `null` included.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct LoginBody {
    email: String,
    password: String,
    #[serde(default, deserialize_with = "present")]
    old_password: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    device: Option<Value>,
    #[serde(default, deserialize_with = "present")]
    app: Option<bool>,
}

/// `sessionAnswer`: the web app gets the session as a cookie, the Android app its token; with
/// the login device token (`device`).
fn session_answer(
    state: &AppRef,
    client: &ClientInfo,
    token: &str,
    app: bool,
    device: String,
) -> Response {
    let mut headers = HeaderMap::new();
    let mut answer = Map::new();
    if app {
        answer.insert("token".into(), Value::String(token.to_owned()));
    } else {
        cookies::set(&mut headers, client, token, state.secure);
    }
    answer.insert("device".into(), Value::String(device));
    (StatusCode::OK, headers, Json(Value::Object(answer))).into_response()
}

/// POST /api/auth/password/signup: a password account, signed in. The address is proven with
/// the mailed code first (when the server proves addresses).
pub(super) async fn password_signup(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<SignupBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let password_len = schema::js_len(&body.password);
    if !(MIN_PASSWORD_LENGTH..=1024).contains(&password_len) {
        return Err(ApiError::Invalid("password: Invalid length".into()));
    }
    if body.old_password.is_some() || body.device.is_some() {
        return Err(ApiError::Invalid("Invalid type: Expected never".into()));
    }
    if body.kdf.as_ref().is_some_and(|k| !acceptable_login_kdf(k)) {
        return Err(ApiError::Invalid("kdf: Invalid input".into()));
    }
    schema::locale(body.locale.as_deref())?;
    if let Some(invite) = &body.invite
        && !schema::token43(invite)
    {
        return Err(ApiError::Invalid("invite: Invalid format".into()));
    }
    if let Some(code) = &body.code {
        schema::at_most(code, 16, "code")?;
    }
    // `v.fallback`: an invalid campaign is dropped, never a reason to refuse.
    let signup_ref = match &body.signup_ref {
        Some(Value::String(r)) if schema::signup_ref(r) => Some(r.as_str()),
        _ => None,
    };

    if signup_refused(&state, body.invite.as_deref()) {
        return Err(refused(StatusCode::FORBIDDEN, "signup_disabled"));
    }
    let limits = Limits::of(&state);
    if let Some(ip) = &client.ip
        && !limits.per_ip.take(ip, 1).await?
    {
        return Err(too_many());
    }
    // A bad invitation is refused before the email is looked at (and none is ported).
    if body.invite.is_some() {
        return Err(invalid_invite());
    }
    let db = state.pool.get().await?;
    if proves_emails(&state.config) {
        let Some(code) = &body.code else {
            return Err(refused(StatusCode::BAD_REQUEST, "code_required"));
        };
        let check = email_codes::check_email_code(
            &**db,
            &state.data_key,
            CodePurpose::Signup,
            &email,
            None,
            code,
            true,
        )
        .await?;
        if check != CodeCheck::Ok {
            return Err(code_refused(check));
        }
    }
    // No connection is held across argon2 (seconds, in a line): a burst of sign-ups and logins
    // mustn't take the pool from everything else.
    drop(db);
    let hash = passwords::hash_in(&ARGON2_SLOTS, &body.password)
        .await
        .ok_or_else(busy)??;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    // A code proved the address; without SMTP nobody could confirm it: confirmed either way.
    let user_id = auth::create_password_user(
        &tx,
        &state.data_key,
        &email,
        &hash,
        body.kdf.as_ref(),
        true,
        signup_ref,
    )
    .await?;
    tx.commit().await?;
    let Some(user_id) = user_id else {
        return Err(refused(StatusCode::CONFLICT, "email_taken"));
    };
    let token = auth::create_session(
        &**db,
        user_id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    let device = login_devices::new_login_device(&state.data_key, &email)?;
    Ok(session_answer(
        &state,
        &client,
        &token,
        body.app == Some(true),
        device,
    ))
}

/// POST /api/auth/password/login. Failures count per address and email, per address, and per
/// email (or per device token, for a device that signed in to the address before); a success
/// gives back what it counted. Two-step sign-in isn't ported: an account with it on is refused
/// (501 `not_ported`), never let in without its code.
pub(super) async fn password_login(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<LoginBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    schema::at_most(&body.password, 1024, "password")?;
    let old = match &body.old_password {
        None => None,
        Some(Value::String(old)) => {
            schema::at_most(old, 1024, "oldPassword")?;
            Some(old.as_str())
        }
        Some(_) => return Err(ApiError::Invalid("oldPassword: Invalid type".into())),
    };
    let device = match &body.device {
        None => None,
        Some(Value::String(d)) => {
            schema::at_most(d, 128, "device")?;
            Some(d.as_str())
        }
        Some(_) => return Err(ApiError::Invalid("device: Invalid type".into())),
    };

    let limits = Limits::of(&state);
    let ip = client.ip.clone().unwrap_or_else(|| "unknown".into());
    let pair = format!("{ip}|{email}");
    // Counted before argon2 runs; a success gives it back.
    let known = login_devices::is_login_device(&state.data_key, &email, device);
    let third = match device {
        Some(d) if known => (&limits.device_failures, d),
        _ => (&limits.email_failures, email.as_str()),
    };
    let checks = [
        (&limits.throttle, pair.as_str()),
        (&limits.ip_failures, ip.as_str()),
        third,
    ];
    let mut taken = Vec::with_capacity(checks.len());
    for (throttle, key) in checks {
        taken.push(throttle.take(key).await?);
    }
    let refund = async || -> Result<(), ApiError> {
        for ((throttle, key), took) in checks.iter().zip(&taken) {
            if *took {
                throttle.refund(key).await?;
            }
        }
        Ok(())
    };
    if taken.contains(&false) {
        refund().await?;
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let user = auth::find_password_user(&**db, &state.data_key, &email).await?;
    // No connection is held across argon2 (seconds, in a line), nor while the throttles' counter
    // takes its own: a burst of logins mustn't take the pool from everything else.
    drop(db);
    let hash = match user.as_ref().and_then(|u| u.password_hash.as_deref()) {
        Some(hash) => hash.to_owned(),
        // A wrong email takes as long as a wrong password.
        None => passwords::dummy_hash().await?.to_owned(),
    };
    let Some(check) = passwords::verify_login_in(&ARGON2_SLOTS, &hash, &body.password, old).await
    else {
        refund().await?;
        return Err(busy());
    };
    let check = check?;
    let user = match user {
        Some(user) if user.password_hash.is_some() && check != LoginCheck::Wrong => user,
        _ => return Err(refused(StatusCode::UNAUTHORIZED, "invalid_credentials")),
    };
    if check == LoginCheck::Old {
        // The hash of the authKey from Ensydo's labels takes its place; best effort.
        match passwords::hash_in(&ARGON2_SLOTS, &body.password).await {
            Some(Ok(new)) => {
                let upgraded = async {
                    let db = state.pool.get().await?;
                    auth::upgrade_hash(&**db, user.id, &hash, &new).await
                };
                if let Err(err) = upgraded.await {
                    tracing::warn!("upgrading a password hash failed: {err}");
                }
            }
            Some(Err(err)) => tracing::warn!("upgrading a password hash failed: {err}"),
            None => {}
        }
    }
    refund().await?;
    limits.throttle.succeed(&pair).await?;
    // The password was right: this device gets a token for the address either way.
    let fresh = match device {
        Some(d) if known => d.to_owned(),
        _ => login_devices::new_login_device(&state.data_key, &email)?,
    };
    let db = state.pool.get().await?;
    let two_step = db
        .query_opt(
            "select 1 from totp_factors where user_id = $1 and confirmed_at is not null",
            &[&user.id],
        )
        .await?
        .is_some();
    if two_step {
        return Err(refused(StatusCode::NOT_IMPLEMENTED, "not_ported"));
    }
    let token = auth::create_session(
        &**db,
        user.id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    Ok(session_answer(
        &state,
        &client,
        &token,
        body.app == Some(true),
        fresh,
    ))
}

/// POST /api/auth/logout: the session goes, and the cookie with it.
pub(super) async fn logout(
    State(state): State<AppRef>,
    client: ClientInfo,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    if let Some(token) = state.session_token(&headers) {
        let db = state.pool.get().await?;
        auth::delete_session(&**db, &token).await?;
    }
    let mut out = HeaderMap::new();
    cookies::clear(&mut out, &client, state.secure);
    Ok((StatusCode::NO_CONTENT, out).into_response())
}
