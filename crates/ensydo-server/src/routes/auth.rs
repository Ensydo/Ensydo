//! routes/auth.ts: password sign-up and login, logout, what the login screen and the privacy note
//! read (`/auth/methods`, `/instance`, `/auth/password/params`), and the apps' sign-in through the
//! browser (`/auth/app-*`), two-step sign-in's second step, and the links that sign someone up
//! (`/auth/invitation*`: invitations, pending shares' sign-up links and the setup link).

use axum::Json;
use axum::extract::State;
use axum::response::{Html, IntoResponse, Response};
use base64ct::{Base64UrlUnpadded, Encoding};
use ensydo_kernel::keys::{DEFAULT_KDF, acceptable_login_kdf};
use ensydo_types::keys::KdfParams;
use http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::schema;
use crate::auth;
use crate::config::{Signup, discovery_on, proves_emails};
use crate::email_codes::{self, CodeCheck, CodePurpose};
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, JsonBody, cookies, no_content};
use crate::invitations::{self, Preview, SetupRefused};
use crate::limits::SharedLimiter;
use crate::login_devices;
use crate::logins;
use crate::mail;
use crate::passwords::{
    self, ARGON2_SLOTS, LOGIN_PLACE_WAIT, LOGINS_PER_ADDRESS, LoginCheck, LoginThrottle,
    MIN_PASSWORD_LENGTH,
};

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

/// The auth routes' rate limits, by name and number.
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

/// Sign-up while it's off (PASSWORD_SIGNUP=invite without an invitation), or without the setup
/// link while the instance waits for it (`needsSetup`): `signup_disabled`.
async fn signup_refused(state: &AppRef, invite: Option<&str>) -> Result<bool, ApiError> {
    if state.config.password_signup != Signup::Open && invite.is_none() {
        return Ok(true);
    }
    let setup = state.config.setup_token.as_deref();
    Ok(!invitations::is_setup_token(setup, invite) && awaiting_setup(state).await?)
}

fn invalid_invite() -> ApiError {
    refused(StatusCode::BAD_REQUEST, "invalid_invite")
}

/// What the join page shows for a link's token (`previewJoin`): the setup link while it's
/// needed, an admin's invitation, or (on open sign-up only, so it never lets anyone into an
/// invite-only server) a pending share's sign-up link.
async fn preview_join(state: &AppRef, token: &str) -> Result<Option<Preview>, ApiError> {
    if invitations::is_setup_token(state.config.setup_token.as_deref(), Some(token)) {
        return Ok(awaiting_setup(state).await?.then(|| Preview {
            from: None,
            email: String::new(),
        }));
    }
    let db = state.pool.get().await?;
    if let Some(preview) = invitations::preview_invitation(&**db, &state.data_key, token).await? {
        return Ok(Some(preview));
    }
    if state.config.password_signup != Signup::Open {
        return Ok(None);
    }
    invitations::preview_pending_token(&**db, &state.data_key, token).await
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
    if signup_refused(&state, body.invite.as_deref()).await? {
        return Err(refused(StatusCode::FORBIDDEN, "signup_disabled"));
    }
    if let Some(invite) = &body.invite
        && preview_join(&state, invite).await?.is_none()
    {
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
            // Stored either way, so checking a code answers alike too; with an account there,
            // nobody gets to see it.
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
            drop(db);
            if exists {
                mail::send_email_have_account(&mail, &state.config.app_url, &email, &locale)
                    .await
                    .map_err(|e| e.to_string())
            } else {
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
pub(super) fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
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

    let invite = body.invite.as_deref();
    if signup_refused(&state, invite).await? {
        return Err(refused(StatusCode::FORBIDDEN, "signup_disabled"));
    }
    let limits = Limits::of(&state);
    if let Some(ip) = &client.ip
        && !limits.per_ip.take(ip, 1).await?
    {
        return Err(too_many());
    }
    // A bad invitation is refused before the email is looked at: otherwise its answer would tell
    // anyone without one who has an account. Using it up in the account's transaction stays the
    // real check.
    let preview = match invite {
        Some(invite) => Some(
            preview_join(&state, invite)
                .await?
                .ok_or_else(invalid_invite)?,
        ),
        None => None,
    };
    let setup_token = state.config.setup_token.as_deref();
    // The address is proven with a code first, unless the invitation came to it, or it's the
    // setup link: only the operator has it.
    let vouched = preview.as_ref().is_some_and(|p| {
        p.email.to_lowercase() == email || invitations::is_setup_token(setup_token, invite)
    });
    let db = state.pool.get().await?;
    if proves_emails(&state.config) && !vouched {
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
    let Some(user_id) = user_id else {
        return Err(refused(StatusCode::CONFLICT, "email_taken"));
    };
    if invite.is_some() || setup_token.is_some() {
        // The setup link instead of an invitation; refused when it's needed and missing, or
        // given while an admin exists.
        match invitations::setup_account(&tx, setup_token, user_id, invite).await? {
            Err(SetupRefused::Required) => {
                return Err(refused(StatusCode::FORBIDDEN, "signup_disabled"));
            }
            Err(SetupRefused::InvalidInvite) => return Err(invalid_invite()),
            Ok(true) => {}
            Ok(false) => {
                if let Some(invite) = invite {
                    let used =
                        match invitations::use_invitation(&tx, &state.data_key, invite, user_id)
                            .await?
                        {
                            Some(email) => Some(email),
                            // A pending share's sign-up link, on open sign-up only.
                            None if state.config.password_signup == Signup::Open => {
                                invitations::use_pending_token(&tx, &state.data_key, invite).await?
                            }
                            None => None,
                        };
                    if used.is_none() {
                        return Err(invalid_invite());
                    }
                }
            }
        }
    }
    tx.commit().await?;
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
/// gives back what it counted. With two-step sign-in on, the answer is the second step's token.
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
    // The address first: past its limit, nothing about the others is stored.
    let checks = [
        (&limits.ip_failures, ip.as_str()),
        (&limits.throttle, pair.as_str()),
        third,
    ];
    let mut taken = 0;
    for (throttle, key) in checks {
        if !throttle.take(key).await? {
            break;
        }
        taken += 1;
    }
    let refund = async || -> Result<(), ApiError> {
        for (throttle, key) in checks.iter().take(taken) {
            throttle.refund(key).await?;
        }
        Ok(())
    };
    if taken < checks.len() {
        refund().await?;
        return Err(too_many());
    }
    // One address has only some of the line's places; held until the answer.
    let _place = match client.ip.as_deref() {
        None => None,
        Some(ip) => {
            let place = LOGINS_PER_ADDRESS.wait(ip, LOGIN_PLACE_WAIT).await;
            if place.is_none() {
                refund().await?;
                return Err(busy());
            }
            place
        }
    };
    // A few rounds: argon2 takes a while, and when the account's hash changed meanwhile (another
    // login brought it up to date, or the password was changed), the password is checked again.
    let mut rounds = 0;
    let (user, proven) = loop {
        rounds += 1;
        let db = state.pool.get().await?;
        let user = auth::find_password_user(&**db, &state.data_key, &email).await?;
        // No connection is held across argon2 (seconds, in a line), nor while the throttles'
        // counter takes its own: a burst of logins mustn't take the pool from everything else.
        drop(db);
        let hash = match user.as_ref().and_then(|u| u.password_hash.as_deref()) {
            Some(hash) => hash.to_owned(),
            // A wrong email takes as long as a wrong password.
            None => passwords::dummy_hash().await?.to_owned(),
        };
        let Some(check) =
            passwords::verify_login_in(&ARGON2_SLOTS, &hash, &body.password, old).await
        else {
            refund().await?;
            return Err(busy());
        };
        let check = check?;
        let user = match user {
            Some(user) if user.password_hash.is_some() && check != LoginCheck::Wrong => user,
            _ => return Err(refused(StatusCode::UNAUTHORIZED, "invalid_credentials")),
        };
        // The hash this login proved, as the account has it from here on.
        let mut proven = hash;
        if check == LoginCheck::Old {
            // The hash of the authKey from Ensydo's labels takes its place; best effort.
            match passwords::hash_in(&ARGON2_SLOTS, &body.password).await {
                Some(Ok(new)) => {
                    let upgraded = async {
                        let db = state.pool.get().await?;
                        auth::upgrade_hash(&**db, user.id, &proven, &new).await
                    };
                    match upgraded.await {
                        Ok(true) => proven = new,
                        Ok(false) => {}
                        Err(err) => tracing::warn!("upgrading a password hash failed: {err}"),
                    }
                }
                Some(Err(err)) => tracing::warn!("upgrading a password hash failed: {err}"),
                None => {}
            }
        }
        let db = state.pool.get().await?;
        if still_proven(&**db, user.id, &proven).await? {
            break (user, proven);
        }
        drop(db);
        if rounds == 3 {
            refund().await?;
            return Err(busy());
        }
    };
    refund().await?;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    // A password changed since ended every login with the old one, this one too. The lock holds a
    // change back until this session is there for it to end.
    if !still_proven(&tx, user.id, &proven).await? {
        return Err(refused(StatusCode::UNAUTHORIZED, "invalid_credentials"));
    }
    // The password was right: this device gets a token for the address either way.
    let fresh = match device {
        Some(d) if known => d.to_owned(),
        _ => login_devices::new_login_device(&state.data_key, &email)?,
    };
    // Two-step sign-in on (nLGOWYoo): no session yet, the code comes first (POST
    // /auth/two-step with this token).
    if crate::two_step::is_on(&tx, user.id).await? {
        let challenge = crate::two_step::create_challenge(&tx, user.id).await?;
        tx.commit().await?;
        drop(db);
        limits.throttle.succeed(&pair).await?;
        return Ok(Json(json!({ "twoStep": challenge, "device": fresh })).into_response());
    }
    let token = auth::create_session(
        &tx,
        user.id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    tx.commit().await?;
    drop(db);
    limits.throttle.succeed(&pair).await?;
    Ok(session_answer(
        &state,
        &client,
        &token,
        body.app == Some(true),
        fresh,
    ))
}

/// Whether the account still has the password hash a login proved; in a transaction, the lock
/// holds a password change back until it's over.
async fn still_proven(db: &impl GenericClient, user: Uuid, hash: &str) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from users where id = $1 and password_hash = $2 for share",
            &[&user, &hash],
        )
        .await?
        .is_some())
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

/// Where the Android app's sign-in comes back without App Links (a private-use scheme, RFC 8252):
/// `APP_CALLBACK`.
pub const APP_CALLBACK: &str = "com.ensydo.app://auth";
/// The Android app's sign-in redirect as a verified App Link, on this server: `APP_LINK_CALLBACK`.
pub const APP_LINK_CALLBACK: &str = "/api/auth/app-callback";
/// The browser extension's sign-in redirect, a page of the server's own: `APP_DONE`.
pub const APP_DONE: &str = "/api/auth/app-done";
/// The native Android app's sign-in page, where the browser goes when it can't open the app.
pub const APP_NATIVE: &str = "/api/auth/app-native";
/// The Android app's package: config.ts `ANDROID_PACKAGE`.
pub const ANDROID_PACKAGE: &str = "com.ensydo.app";
/// The native Android app's package (`apps/android/native`), which installs beside the
/// Capacitor app: assetlinks.json lets it use this domain's passkeys, not open its links.
pub const NATIVE_ANDROID_PACKAGE: &str = "com.ensydo.nativeapp";
/// How long an app's one-time code lives: `APP_CODE_TTL_MS`.
const APP_CODE_TTL_MS: i64 = 2 * MINUTE_MS;
/// How long a device link lives (links.ts `LINK_TTL_MS`).
const LINK_TTL_MS: i64 = 10 * MINUTE_MS;

/// Whether the instance waits for its setup link: a token is set and there's no admin yet
/// (setup-token.ts `setupPending`; it caches the admin once seen, this asks each time).
async fn awaiting_setup(state: &AppRef) -> Result<bool, ApiError> {
    if state.config.setup_token.is_none() {
        return Ok(false);
    }
    let db = state.pool.get().await?;
    Ok(db
        .query_opt("select 1 from users where role = 'admin' limit 1", &[])
        .await?
        .is_none())
}

/// WebAuthn needs a secure context: https, or localhost in development. The passkeys' RP ID
/// when they're on.
fn passkey_rp_id(state: &AppRef) -> Option<String> {
    let config = &state.config;
    let rp_id = config
        .passkey_rp_id
        .clone()
        .or_else(|| config.app_url.host_str().map(str::to_owned))?;
    (config.app_url.scheme() == "https" || rp_id == "localhost").then_some(rp_id)
}

/// GET /api/auth/methods: which logins this instance offers, for the login screen. Until the
/// setup link made the admin, sign-up looks invite-only.
pub(super) async fn methods(State(state): State<AppRef>) -> Result<Json<Value>, ApiError> {
    let config = &state.config;
    let setup = awaiting_setup(&state).await?;
    let mut out = Map::new();
    out.insert("password".into(), Value::Bool(true));
    out.insert(
        "signup".into(),
        Value::Bool(config.password_signup == Signup::Open && !setup),
    );
    if config.password_signup == Signup::Invite || setup {
        out.insert("inviteOnly".into(), Value::Bool(true));
    }
    if state.mail.is_some() {
        out.insert("reset".into(), Value::Bool(true));
    }
    if let Some(rp_id) = passkey_rp_id(&state) {
        out.insert("passkeyRpId".into(), Value::String(rp_id));
    }
    if config.android_play {
        out.insert("androidPlay".into(), Value::Bool(true));
    }
    Ok(Json(Value::Object(out)))
}

/// GET /api/instance: for the privacy note, who runs this instance and which outside services
/// it uses, and the prices with billing on.
pub(super) async fn instance(State(state): State<AppRef>) -> Json<Value> {
    let config = &state.config;
    let mut operator = Map::new();
    if let Some(name) = &config.operator.name {
        operator.insert("name".into(), json!(name));
    }
    if let Some(email) = &config.operator.email {
        operator.insert("email".into(), json!(email));
    }
    let telemetry = match &config.telemetry {
        None => "none",
        Some(t) if t.default_on => "on",
        Some(_) => "off",
    };
    // pending-shares.ts `pendingVia`
    let share_invites = match config.password_signup {
        Signup::Open if state.mail.is_some() => json!("email"),
        Signup::Open => Value::Null,
        _ => json!("admin"),
    };
    let models = match (&config.models.url, &config.downloads, &config.models.dir) {
        (Some(url), _, _) => json!(url),
        (None, Some(_), _) => json!("/api/models"),
        (None, None, Some(_)) if config.static_dir.is_some() => json!("/models"),
        _ => Value::Null,
    };
    let mut out = Map::new();
    out.insert("operator".into(), Value::Object(operator));
    out.insert("telemetry".into(), json!(telemetry));
    if config.usage_stats {
        out.insert("usageStats".into(), Value::Bool(true));
    }
    out.insert("email".into(), json!(config.mail.is_some()));
    out.insert("shareInvites".into(), share_invites);
    out.insert("discovery".into(), json!(discovery_on(config)));
    out.insert("files".into(), json!(config.files.is_some()));
    out.insert("fcm".into(), json!(config.fcm.is_some()));
    out.insert(
        "billing".into(),
        config
            .billing
            .as_ref()
            .map_or(Value::Null, crate::billing::billing_info),
    );
    out.insert(
        "donate".into(),
        config
            .donate
            .as_ref()
            .map_or(Value::Null, |d| json!({ "url": d.url })),
    );
    out.insert("feedback".into(), json!(config.feedback));
    out.insert("models".into(), models);
    Json(Value::Object(out))
}

#[derive(Deserialize)]
pub(super) struct ParamsBody {
    email: String,
}

/// POST /api/auth/password/params: what the login keys are derived with, before login (core
/// `deriveAllLoginKeys`), and whether the hash or the login slot may still be from todo's labels:
/// the app then derives those keys too, and without them it couldn't open such a slot. It says
/// nothing about what a login takes. An unknown address gets what a new account would.
pub(super) async fn password_params(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<ParamsBody>,
) -> Result<Response, ApiError> {
    let email = schema::email(&body.email)?;
    let asked = SharedLimiter::new(state.counter.clone(), "login-params", 60, HOUR_MS);
    if let Some(ip) = &client.ip
        && !asked.take(ip, 1).await?
    {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    let user = auth::find_password_user(&**db, &state.data_key, &email).await?;
    let answer = match user {
        Some(u) if u.password_hash.is_some() => json!({
            "kdf": u.login_kdf,
            "labels": if u.labels == Some(2) && !u.old_slot { 2 } else { 1 },
        }),
        _ => json!({ "kdf": DEFAULT_KDF, "labels": 2 }),
    };
    let mut res = Json(answer).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// The query's first value of `name`, as `URLSearchParams.get`.
fn query_param(uri: &Uri, name: &str) -> Option<String> {
    url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes())
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

/// hono/html's escaping of an interpolated value.
fn escape_html(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// GET /api/auth/app-done: where the browser extension's sign-in ends; the extension takes the
/// code from the URL and closes the tab. In case it doesn't, the page says what happened.
pub(super) async fn app_done(uri: Uri) -> Html<String> {
    let done = if query_param(&uri, "code").is_some_and(|c| !c.is_empty()) {
        "Logged in. You can close this tab."
    } else {
        "Login failed."
    };
    Html(format!(
        r#"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ensydo</title><p style="font:16px system-ui;margin:3em;text-align:center">{done}</p>"#
    ))
}

/// GET /api/auth/app-callback: where the Android app's sign-in ends with App Links. A browser
/// shows this page when Android didn't open the app: a button hands the same URL to the app by
/// its package name.
pub(super) async fn app_callback(State(state): State<AppRef>, uri: Uri) -> Response {
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    let mut has_code = false;
    for name in ["code", "link", "state", "login_error"] {
        if let Some(value) = query_param(&uri, name) {
            has_code |= name == "code";
            q.append_pair(name, &value);
        }
    }
    let host = state.config.app_url[url::Position::BeforeHost..url::Position::AfterPort].to_owned();
    let intent = format!(
        "intent://{host}{APP_LINK_CALLBACK}?{}#Intent;scheme=https;package={ANDROID_PACKAGE};end",
        q.finish()
    );
    back_to_app_page(has_code, &intent)
}

/// The page with a "Back to the app" button that opens `intent`.
fn back_to_app_page(has_code: bool, intent: &str) -> Response {
    let done = if has_code {
        "Logged in."
    } else {
        "Login failed."
    };
    let page = format!(
        r#"<!doctype html><meta charset="utf-8" /><meta
              name="viewport"
              content="width=device-width"
            /><title>Ensydo</title>
            <div style="font:16px system-ui;margin:3em auto;max-width:24em;text-align:center">
              <p>{done}</p>
              <p>
                <a
                  href="{intent}"
                  style="display:inline-block;padding:.6em 1.2em;border-radius:.5em;background:#2563eb;color:#fff;text-decoration:none"
                  >Back to the app</a
                >
              </p>
            </div>"#,
        done = escape_html(done),
        intent = escape_html(intent),
    );
    let mut res = Html(page).into_response();
    let headers = res.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    res
}

/// The native Android app's sign-in answer (`q`, the query): an intent for `APP_CALLBACK` that
/// Android hands to `NATIVE_ANDROID_PACKAGE` only, never to another app. Where the browser can't
/// open it, it goes to `fallback` (a page of this server's) instead.
fn native_intent(q: &str, fallback: Option<&str>) -> String {
    let scheme = APP_CALLBACK
        .split_once("://")
        .map_or(APP_CALLBACK, |(s, _)| s);
    let fallback = fallback.map_or_else(String::new, |url| {
        let url: String = url::form_urlencoded::byte_serialize(url.as_bytes()).collect();
        format!("S.browser_fallback_url={url};")
    });
    format!(
        "intent://auth?{q}#Intent;scheme={scheme};package={NATIVE_ANDROID_PACKAGE};{fallback}end"
    )
}

/// GET /api/auth/app-native: the native Android app's sign-in page, where the browser goes when
/// it can't open the app (`login_done`): a button hands the answer to the app by its package name.
pub(super) async fn app_native(uri: Uri) -> Response {
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    let mut has_code = false;
    for name in ["code", "link", "state", "login_error"] {
        if let Some(value) = query_param(&uri, name) {
            has_code |= name == "code";
            q.append_pair(name, &value);
        }
    }
    back_to_app_page(has_code, &native_intent(&q.finish(), None))
}

/// A browser on a phone or tablet: the desktop app can't have opened it, so a desktop sign-in
/// from one is another app's doing (`mobileBrowser`, `/Android|iPhone|iPad|iPod|Mobile/i`).
fn mobile_browser(user_agent: Option<&str>) -> bool {
    user_agent.is_some_and(|ua| {
        let ua = ua.to_lowercase();
        ["android", "iphone", "ipad", "ipod", "mobile"]
            .iter()
            .any(|m| ua.contains(m))
    })
}

/// A new device link without a key, for the app's sign-in from a browser (links.ts
/// `createLink(sql, userId)`): 16 random bytes, base64url, in `handshakes`.
async fn create_link(db: &impl GenericClient, user_id: Uuid) -> Result<String, ApiError> {
    db.execute(
        "delete from handshakes where kind = 'link' and expires_at < now()",
        &[],
    )
    .await?;
    let id = Base64UrlUnpadded::encode_string(&crate::random::bytes::<16>());
    let sql = format!(
        "insert into handshakes (kind, id, user_id, data, expires_at)
         values ('link', $1, $2, '{{}}'::jsonb, now() + {LINK_TTL_MS} * interval '1 millisecond')"
    );
    db.execute(&sql, &[&id, &user_id]).await?;
    Ok(id)
}

/// Where an app's sign-in through the browser goes afterwards (`loginDone`): the Android app,
/// the browser extension or the desktop app (its loopback port), with the app's state. The native
/// Android app (`native`) comes back by the scheme in an intent bound to its package
/// (`native_intent`), with `APP_NATIVE` for when the browser can't open it; refused before this
/// where App Links bring sign-ins back (`app_handoff`).
fn login_done(
    state: &AppRef,
    query: &str,
    to: Option<&str>,
    app_state: &str,
    port: Option<u16>,
) -> String {
    let q = format!("{query}&state={app_state}");
    match (to, port) {
        (Some("extension"), _) => format!("{APP_DONE}?{q}"),
        (Some("desktop"), Some(port)) => format!("http://127.0.0.1:{port}/auth?{q}"),
        (Some("native"), _) => {
            let page = state
                .config
                .app_url
                .join(APP_NATIVE)
                .map_or_else(|_| APP_NATIVE.to_owned(), String::from);
            native_intent(&q, Some(&format!("{page}?{q}")))
        }
        _ if state.config.app_link_login => {
            let callback = state
                .config
                .app_url
                .join(APP_LINK_CALLBACK)
                .map_or_else(|_| APP_LINK_CALLBACK.to_owned(), String::from);
            format!("{callback}?{q}")
        }
        _ => format!("{APP_CALLBACK}?{q}"),
    }
}

#[derive(Deserialize)]
pub(super) struct HandoffBody {
    challenge: String,
    state: String,
    #[serde(default, deserialize_with = "present")]
    to: Option<String>,
    #[serde(default, deserialize_with = "present")]
    port: Option<f64>,
}

/// base64url characters only, `min..=max` of them.
fn base64url_of(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// POST /api/auth/app-handoff: the Android app (or the desktop app, or the extension) signs in
/// with the browser's session. A new session goes to the app as a one-time code in the redirect,
/// with a device link the browser seals the master key to.
pub(super) async fn app_handoff(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<HandoffBody>,
) -> Result<Response, ApiError> {
    if !base64url_of(&body.challenge, 43, 43) {
        return Err(ApiError::Invalid("challenge: Invalid format".into()));
    }
    if !base64url_of(&body.state, 16, 64) {
        return Err(ApiError::Invalid("state: Invalid format".into()));
    }
    let to = match body.to.as_deref() {
        None => None,
        Some(to @ ("desktop" | "extension" | "native")) => Some(to),
        Some(_) => return Err(ApiError::Invalid("to: Invalid type".into())),
    };
    let port = match body.port {
        None => None,
        Some(p) if p.fract() == 0.0 && (1024.0..=65535.0).contains(&p) =>
        {
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "whole and in u16's range: the conversion is exact"
            )]
            Some(p as u16)
        }
        Some(_) => return Err(ApiError::Invalid("port: Invalid value".into())),
    };
    // The desktop app: only to its loopback port, and never from a phone's browser, where any
    // app may have asked (and listen on 127.0.0.1).
    if to == Some("desktop") && (port.is_none() || mobile_browser(client.user_agent.as_deref())) {
        return Err(refused(StatusCode::BAD_REQUEST, "bad_request"));
    }
    // The native app as com.ensydo.nativeapp, from before it became com.ensydo.app: nobody has to
    // have it any more, so any app may be installed under that name, which is all its intent
    // checks. Where App Links bring the answer to the verified app, there's no way around them.
    if to == Some("native") && state.config.app_link_login {
        return Err(refused(StatusCode::BAD_REQUEST, "bad_request"));
    }
    let user_id = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    logins::hold_session(&tx, user_id, caller.session.id).await?;
    // Handed on, not signed in: the app re-checks before sign-in changes. The extension's is
    // listed as the extension, not as this browser.
    let token = auth::create_session(
        &tx,
        user_id,
        client.user_agent.as_deref(),
        to == Some("extension"),
        None,
        false,
    )
    .await?;
    let code = auth::create_app_code(&tx, &token, &body.challenge, APP_CODE_TTL_MS).await?;
    let link = create_link(&tx, user_id).await?;
    tx.commit().await?;
    let redirect = login_done(
        &state,
        &format!("code={code}&link={link}"),
        to,
        &body.state,
        port,
    );
    Ok(Json(json!({ "link": link, "redirect": redirect })).into_response())
}

#[derive(Deserialize)]
pub(super) struct AppTokenBody {
    code: String,
    verifier: String,
}

/// POST /api/auth/app-token: the app trades the one-time code from its sign-in redirect, plus
/// the secret whose hash it sent, for its session token. A stolen code alone is useless.
pub(super) async fn app_token(
    State(state): State<AppRef>,
    JsonBody(body): JsonBody<AppTokenBody>,
) -> Result<Response, ApiError> {
    schema::at_most(&body.code, 100, "code")?;
    if !(43..=128).contains(&schema::js_len(&body.verifier)) {
        return Err(ApiError::Invalid("verifier: Invalid length".into()));
    }
    let invalid = || refused(StatusCode::BAD_REQUEST, "invalid_code");
    let db = state.pool.get().await?;
    let entry = auth::take_app_code(&**db, &body.code)
        .await?
        .ok_or_else(invalid)?;
    let hash: [u8; 32] = Sha256::digest(body.verifier.as_bytes()).into();
    let expected = schema::base64_key32(&entry.challenge, true).ok_or_else(invalid)?;
    if !bool::from(hash.ct_eq(&expected)) {
        return Err(invalid());
    }
    Ok(Json(json!({ "token": entry.token })).into_response())
}

/// `signInAdded`: emails the user that a way in was added (a passkey, an API key, a paired agent),
/// with how the account signs in now. Only to a confirmed address: anyone can sign up with someone
/// else's. Runs after the answer; a failure is only logged (without the address).
pub(crate) fn sign_in_added(
    state: &AppRef,
    user_id: Uuid,
    added: mail::Added,
    user_agent: Option<&str>,
) {
    let Some(sender) = state.mail.clone() else {
        return;
    };
    let state = state.clone();
    let device =
        ensydo_kernel::devices::coarse_user_agent(user_agent.filter(|ua| !ua.is_empty()), false);
    tokio::spawn(async move {
        let sent = async {
            let db = state.pool.get().await.map_err(|e| e.to_string())?;
            let row = db
                .query_opt(
                    "select email_enc, locale, password_hash is not null as password,
                       (select count(*) from passkeys where user_id = $1) as passkeys
                     from users where id = $1 and email_verified",
                    &[&user_id],
                )
                .await
                .map_err(|e| e.to_string())?;
            drop(db);
            let Some(row) = row else { return Ok(()) };
            let sealed: Option<Vec<u8>> = row.try_get("email_enc").map_err(|e| e.to_string())?;
            let Some(sealed) = sealed else { return Ok(()) };
            let to = state
                .data_key
                .open_email(&sealed)
                .map_err(|e| e.to_string())?;
            let locale: String = row.try_get("locale").map_err(|e| e.to_string())?;
            let notice = mail::SignInAddedNotice {
                added,
                device,
                password: row.try_get("password").map_err(|e| e.to_string())?,
                passkeys: row.try_get("passkeys").map_err(|e| e.to_string())?,
            };
            mail::send_sign_in_added(&sender, &state.config.app_url, &to, &locale, &notice)
                .await
                .map_err(|e| e.to_string())
        };
        if let Err(e) = sent.await {
            tracing::warn!("sign-in notice email failed: {e}");
        }
    });
}

#[derive(Deserialize)]
pub(super) struct TwoStepBody {
    challenge: String,
    code: String,
    #[serde(default, deserialize_with = "present")]
    app: Option<bool>,
}

/// POST /api/auth/two-step: the login's second step with two-step sign-in on: the
/// authenticator's code (or a backup code) for the token the password login answered with. Five
/// wrong codes per token, then it starts with the password again; wrong codes count against the
/// address as well.
pub(super) async fn two_step(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<TwoStepBody>,
) -> Result<Response, ApiError> {
    use crate::two_step::Used;
    schema::at_most(&body.challenge, 64, "challenge")?;
    super::two_step::code(&body.code)?;
    let limits = Limits::of(&state);
    let ip = client.ip.as_deref().unwrap_or("unknown");
    if !limits.ip_failures.take(ip).await? {
        return Err(too_many());
    }
    let code_failures = LoginThrottle::new(state.counter.clone(), "two-step-code");
    // No connection is held while a limit is counted: the counter takes its own.
    let opened = {
        let db = state.pool.get().await?;
        crate::two_step::open_challenge(&**db, &body.challenge).await?
    };
    let Some(user_id) = opened else {
        return Err(refused(StatusCode::BAD_REQUEST, "expired"));
    };
    let user_key = user_id.to_string();
    if !code_failures.take(&user_key).await? {
        return Err(too_many());
    }
    let used = {
        let db = state.pool.get().await?;
        let now = crate::two_step::now_ms();
        crate::two_step::check_code(&**db, &state.data_key, user_id, &body.code, now).await?
    };
    let Some(used) = used else {
        return Err(refused(StatusCode::BAD_REQUEST, "wrong_code"));
    };
    limits.ip_failures.refund(ip).await?;
    code_failures.succeed(&user_key).await?;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    if !crate::two_step::finish_challenge(&tx, user_id, &body.challenge).await? {
        return Err(refused(StatusCode::BAD_REQUEST, "expired"));
    }
    let token = auth::create_session(
        &tx,
        user_id,
        client.user_agent.as_deref(),
        auth::from_extension(client.origin.as_deref()),
        None,
        true,
    )
    .await?;
    tx.commit().await?;
    let mut headers = HeaderMap::new();
    let mut answer = Map::new();
    if body.app == Some(true) {
        answer.insert("token".into(), Value::String(token));
    } else {
        cookies::set(&mut headers, &client, &token, state.secure);
    }
    if used == Used::Backup {
        let left = crate::two_step::state(&**db, user_id).await?.backup_codes;
        answer.insert("backupLeft".into(), json!(left));
    }
    Ok((StatusCode::OK, headers, Json(Value::Object(answer))).into_response())
}

#[derive(Deserialize)]
pub(super) struct InvitationBody {
    token: String,
}

/// POST /api/auth/invitation: the join page's look at a link: who invited, and to which address.
/// 404 when it's no longer valid, without saying why.
pub(super) async fn invitation(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<InvitationBody>,
) -> Result<Response, ApiError> {
    if !schema::token43(&body.token) {
        return Err(ApiError::Invalid("token: Invalid format".into()));
    }
    if let Some(ip) = &client.ip
        && !SharedLimiter::new(state.counter.clone(), "invite-peek", 30, HOUR_MS)
            .take(ip, 1)
            .await?
    {
        return Err(too_many());
    }
    match preview_join(&state, &body.token).await? {
        Some(preview) => Ok(Json(preview).into_response()),
        None => Err(refused(StatusCode::NOT_FOUND, "not_found")),
    }
}

fn join_handles(state: &AppRef) -> SharedLimiter {
    SharedLimiter::new(state.counter.clone(), "join-handle", 30, HOUR_MS)
}

/// POST /api/auth/invitation/handle: a one-time handle for a link that works now, for the Play
/// link's referrer.
pub(super) async fn invitation_handle(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<InvitationBody>,
) -> Result<Response, ApiError> {
    if !schema::token43(&body.token) {
        return Err(ApiError::Invalid("token: Invalid format".into()));
    }
    if let Some(ip) = &client.ip
        && !join_handles(&state).take(ip, 1).await?
    {
        return Err(too_many());
    }
    if preview_join(&state, &body.token).await?.is_none() {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    let db = state.pool.get().await?;
    let handle = invitations::create_join_handle(&**db, &body.token).await?;
    Ok(Json(json!({ "handle": handle })).into_response())
}

#[derive(Deserialize)]
pub(super) struct ClaimBody {
    handle: String,
}

/// POST /api/auth/invitation/claim: the app Play installed swaps the handle for the link's
/// token, once. 404 when it's unknown, used or expired.
pub(super) async fn invitation_claim(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<ClaimBody>,
) -> Result<Response, ApiError> {
    if !schema::token43(&body.handle) {
        return Err(ApiError::Invalid("handle: Invalid format".into()));
    }
    if let Some(ip) = &client.ip
        && !join_handles(&state).take(ip, 1).await?
    {
        return Err(too_many());
    }
    let db = state.pool.get().await?;
    match invitations::claim_join_handle(&**db, &body.handle).await? {
        Some(token) => Ok(Json(json!({ "token": token })).into_response()),
        None => Err(refused(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// The routes of routes/auth.ts beyond sign-up and login, then the rest of auth's modules
/// (task 9bHpm352).
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/auth/methods", methods)?
        .route("GET /api/instance", instance)?
        .route_with_limit("POST /api/auth/password/params", 4096, password_params)?
        .route("GET /api/auth/app-done", app_done)?
        .route("GET /api/auth/app-callback", app_callback)?
        .route("GET /api/auth/app-native", app_native)?
        .route("POST /api/auth/app-handoff", app_handoff)?
        .route("POST /api/auth/app-token", app_token)?
        .route_with_limit("POST /api/auth/two-step", 1024, two_step)?
        .route("POST /api/auth/invitation", invitation)?
        .route("POST /api/auth/invitation/handle", invitation_handle)?
        .route("POST /api/auth/invitation/claim", invitation_claim)
        .and_then(super::passkeys::add)
        .and_then(super::two_step::add)
        .and_then(super::password::add)
}
