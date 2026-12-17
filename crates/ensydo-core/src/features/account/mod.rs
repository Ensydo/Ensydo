//! The account flows: signing up and in (two-step too), unlocking on a cold start, signing out,
//! changing the password, the sessions and deleting the account, and what a sign-up asks first
//! (the server's methods, the emailed code, an invitation). Mirrors the web's
//! `api.ts` (`passwordLogin`, `loginParams`, `changePassword`, `twoStepLogin`, `getAuthMethods`,
//! `requestSignupCode`, `previewInvitation`) and
//! `app/account.svelte.ts` (`unlock`, `changePassword`), `app.svelte.ts` (`logout`,
//! `deleteAccount`) and `DeviceList.svelte`, on the kernel's `account.rs` and `keys.rs`.
//!
//! Like the sync engine's calls these are futures on the core's executor
//! ([`crate::features::sync::Host`]): their server calls are [`crate::ServerOp::Fetch`]
//! requests and their meta reads and writes [`crate::StorageOp`]s, answered as the engine's are.
//! Each ends with one notification, [`AccountOp::Done`], holding its [`Outcome`]. Their Argon2id
//! is the effect [`crate::Effect::Compute`], run by the shell off the core's thread.
//!
//! Keys stay in the core: a flow that unlocks the master key keeps it for [`crate::Event::Sync`]'s
//! `Open` (which follows it), never in a request, a trace or `Debug`. Passwords arrive in events
//! as [`Password`], which writes itself as `""`; the key derivation's request holds it as
//! [`Sensitive`], so a trace with a sign-in holds it and doesn't replay (by design).

pub mod api;
#[cfg(feature = "screens")]
pub mod join_link;

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::account::{
    LoginWrapKeys, bind_device, open_password_keys, unlock_from_session, unlock_on_device,
};
use ensydo_kernel::keys::{
    KeyError, PARAMS_BEFORE, checked_login_params, uses_login_key, wrap_with_login_key,
};
use ensydo_kernel::legacy_labels::AllLoginKeys;
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::gate::Gate;
use ensydo_kernel::sync::storage::StorageAdapter;
use ensydo_kernel::sync::transport::{Method, encode_uri_component};
use ensydo_types::keys::{KeyBlob, LoginLabels, LoginParams, UnlockSlot};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use self::api::{Api, DeviceMeta, Failure};
use crate::boundary::Effect;
use crate::feature::Effects;
use crate::features::sync::host::HostStorage;
use crate::features::sync::random::Stream;
use crate::features::sync::{Engine, Host};

/// A password, as it came in: never written out (a trace holds `""`), never in `Debug`.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct Password(pub Zeroizing<String>);

impl std::fmt::Debug for Password {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Password(..)")
    }
}

impl Serialize for Password {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str("")
    }
}

impl<'de> Deserialize<'de> for Password {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d).map(|s| Self(Zeroizing::new(s)))
    }
}

impl From<&str> for Password {
    fn from(s: &str) -> Self {
        Self(Zeroizing::new(s.to_owned()))
    }
}

/// A secret the shell needs to see once (a session token, a new recovery key, a two-step code):
/// written out as it is, since the shell reads it from the request, but never in `Debug`, and
/// wiped when dropped. A trace of a sign-in holds it, as a trace holds decrypted records: traces
/// are for tests and developer builds, never for logs.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct Sensitive(pub Zeroizing<String>);

impl std::fmt::Debug for Sensitive {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Sensitive(..)")
    }
}

impl Serialize for Sensitive {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for Sensitive {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d).map(|s| Self(Zeroizing::new(s)))
    }
}

impl Sensitive {
    /// The secret itself.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl From<String> for Sensitive {
    fn from(s: String) -> Self {
        Self(Zeroizing::new(s))
    }
}

impl From<&str> for Sensitive {
    fn from(s: &str) -> Self {
        Self(Zeroizing::new(s.to_owned()))
    }
}

/// One shared list the person owns, and what becomes of it when the account goes (the web's
/// delete dialog): handed to member `to`, or deleted (`None`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Handover {
    /// The list.
    pub list: String,
    /// The member who keeps it; `None` deletes it.
    pub to: Option<String>,
}

/// What the shell asks of the account. Each carries the time (ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Creates a password account and signs in (`passwordLogin('signup', …)`, then
    /// `openPasswordKeys`, which sets the keys up: the outcome holds the recovery key to show).
    SignUp {
        /// The time.
        now: i64,
        /// The email.
        email: String,
        /// The password.
        password: Password,
        /// The user's language (`getLocale()`), for the server's emails.
        #[serde(default)]
        locale: Option<String>,
        /// An admin's invitation (the join link's token).
        #[serde(default)]
        invite: Option<String>,
        /// The code mailed to `email`, on a server that asks for one.
        #[serde(default)]
        code: Option<String>,
    },
    /// Signs in with a password and unlocks (`passwordLogin('login', …)`, `unlock`).
    SignIn {
        /// The time.
        now: i64,
        /// The email.
        email: String,
        /// The password.
        password: Password,
        /// The login-device token the last sign-in with this email gave (the web keeps them
        /// per email: `loginDevice`), so the server skips its new-device email.
        #[serde(default)]
        device: Option<String>,
    },
    /// The second step of a sign-in that answered [`Outcome::TwoStep`]: the code from the
    /// authenticator app (or a backup code). Ends as the sign-in would have.
    TwoStep {
        /// The time.
        now: i64,
        /// The challenge [`Outcome::TwoStep`] gave.
        challenge: String,
        /// The code.
        code: Sensitive,
    },
    /// A cold start of a signed-in device: the master key from the device copy, without the
    /// server, else from the session (`unlockOnDevice`, then `unlockFromSession`).
    Unlock {
        /// The time.
        now: i64,
        /// The user.
        user_id: String,
    },
    /// Signs out (`app.logout`): refuses while records wait to be pushed unless `force`, then
    /// ends the session on the server (a failure doesn't stop it) and clears the store.
    SignOut {
        /// The time.
        now: i64,
        /// Drop changes that haven't reached the server.
        #[serde(default)]
        force: bool,
    },
    /// Changes a password account's password (`account.changePassword`): the master key is
    /// wrapped with the new one, sent with it.
    ChangePassword {
        /// The time.
        now: i64,
        /// The account's email.
        email: String,
        /// The current password.
        current: Password,
        /// The new one.
        next: Password,
    },
    /// What the server offers (`GET /api/auth/methods`, the web's `getAuthMethods`): open sign-up,
    /// sign-up by invitation only, password reset by email.
    Methods {
        /// The time.
        now: i64,
    },
    /// Asks for the code that proves an address before signing up (`POST /api/auth/signup/code`,
    /// the web's `requestSignupCode`); [`Outcome::CodeSent`] says whether one was mailed.
    SignUpCode {
        /// The time.
        now: i64,
        /// The address.
        email: String,
        /// The language of the mail.
        #[serde(default)]
        locale: Option<String>,
        /// The invitation's token, on an invite-only server.
        #[serde(default)]
        invite: Option<String>,
    },
    /// Who sent an invitation, and to which address (`POST /api/auth/invitation`, the web's
    /// `previewInvitation`).
    Invitation {
        /// The time.
        now: i64,
        /// The invitation's token.
        token: String,
    },
    /// Whether the account's address is confirmed (`GET /api/me`'s `emailVerified`: true also
    /// for an account without one, and an agent's); [`Outcome::EmailStatus`].
    EmailStatus {
        /// The time.
        now: i64,
    },
    /// Mails a code (`POST /api/auth/email/code`, the web's `requestEmailCode`): to confirm the
    /// account's address, or to the new address of a change. [`Outcome::CodeSent`] says whether
    /// it was mailed; `email_taken`, `same_email` and `already_verified` fail with that code.
    EmailCode {
        /// The time.
        now: i64,
        /// What the code is for.
        purpose: EmailCodePurpose,
        /// The new address, for [`EmailCodePurpose::Change`].
        #[serde(default)]
        email: Option<String>,
        /// The language of the mail.
        #[serde(default)]
        locale: Option<String>,
    },
    /// Confirms the account's address with the mailed code (`POST /api/auth/email/confirm`, the
    /// web's `confirmEmail`); fails with `wrong_code` or `expired_code`.
    ConfirmEmail {
        /// The time.
        now: i64,
        /// The code.
        code: String,
    },
    /// The account's sessions (`GET /api/sessions`).
    Sessions {
        /// The time.
        now: i64,
    },
    /// Ends one session (`DELETE /api/sessions/:id`).
    RevokeSession {
        /// The time.
        now: i64,
        /// The session.
        id: String,
    },
    /// Ends every session but this one (`DELETE /api/sessions`).
    RevokeOtherSessions {
        /// The time.
        now: i64,
    },
    /// Deletes the account (`app.deleteAccount`), then clears the store.
    DeleteAccount {
        /// The time.
        now: i64,
        /// The account's email.
        email: String,
        /// Its password.
        password: Password,
        /// What becomes of each shared list the person owns.
        #[serde(default)]
        lists: Vec<Handover>,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::SignUp { now, .. }
            | Self::SignIn { now, .. }
            | Self::TwoStep { now, .. }
            | Self::Unlock { now, .. }
            | Self::SignOut { now, .. }
            | Self::ChangePassword { now, .. }
            | Self::Methods { now }
            | Self::SignUpCode { now, .. }
            | Self::Invitation { now, .. }
            | Self::EmailStatus { now }
            | Self::EmailCode { now, .. }
            | Self::ConfirmEmail { now, .. }
            | Self::Sessions { now }
            | Self::RevokeSession { now, .. }
            | Self::RevokeOtherSessions { now }
            | Self::DeleteAccount { now, .. } => *now,
        }
    }

    fn call(&self) -> Call {
        match self {
            Self::SignUp { .. } => Call::SignUp,
            Self::SignIn { .. } => Call::SignIn,
            Self::TwoStep { .. } => Call::TwoStep,
            Self::Unlock { .. } => Call::Unlock,
            Self::SignOut { .. } => Call::SignOut,
            Self::ChangePassword { .. } => Call::ChangePassword,
            Self::Methods { .. } => Call::Methods,
            Self::SignUpCode { .. } => Call::SignUpCode,
            Self::Invitation { .. } => Call::Invitation,
            Self::EmailStatus { .. } => Call::EmailStatus,
            Self::EmailCode { .. } => Call::EmailCode,
            Self::ConfirmEmail { .. } => Call::ConfirmEmail,
            Self::Sessions { .. } => Call::Sessions,
            Self::RevokeSession { id, .. } => Call::RevokeSession { id: id.clone() },
            Self::RevokeOtherSessions { .. } => Call::RevokeOtherSessions,
            Self::DeleteAccount { .. } => Call::DeleteAccount,
        }
    }
}

/// What an [`Event::EmailCode`] is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EmailCodePurpose {
    /// Confirming the account's address.
    Confirm,
    /// Changing it: the code goes to the new address.
    Change,
}

/// Which event an [`AccountOp::Done`] is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "call",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Call {
    /// [`Event::SignUp`]
    SignUp,
    /// [`Event::SignIn`]
    SignIn,
    /// [`Event::TwoStep`]
    TwoStep,
    /// [`Event::Unlock`]
    Unlock,
    /// [`Event::SignOut`]
    SignOut,
    /// [`Event::ChangePassword`]
    ChangePassword,
    /// [`Event::Methods`]
    Methods,
    /// [`Event::SignUpCode`]
    SignUpCode,
    /// [`Event::Invitation`]
    Invitation,
    /// [`Event::EmailStatus`]
    EmailStatus,
    /// [`Event::EmailCode`]
    EmailCode,
    /// [`Event::ConfirmEmail`]
    ConfirmEmail,
    /// [`Event::Sessions`]
    Sessions,
    /// [`Event::RevokeSession`]
    RevokeSession {
        /// The session.
        id: String,
    },
    /// [`Event::RevokeOtherSessions`]
    RevokeOtherSessions,
    /// [`Event::DeleteAccount`]
    DeleteAccount,
}

/// `InvitationPreview` (protocol.ts): who invited, for the join form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationPreview {
    /// Who invited: the name their app gave, else their email.
    #[serde(default)]
    pub from: Option<String>,
    /// Where it was sent (fills the form's email); empty for the server's setup link, which
    /// fills nothing.
    pub email: String,
}

/// `SessionInfo` (protocol.ts): one of the account's sessions, as Settings › Devices shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    /// Its id.
    pub id: String,
    /// When it began (ISO).
    pub created_at: String,
    /// When it was last used (ISO).
    pub last_seen_at: String,
    /// What the server keeps of its user agent.
    #[serde(default)]
    pub user_agent: Option<String>,
    /// This device's session.
    pub current: bool,
    /// The API key it was made with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key_id: Option<String>,
}

/// How an account flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// Signed in (or up) and unlocked: the engine can open ([`crate::Event::Sync`]'s `Open`).
    /// The shell keeps `token` as the session and sends it with every request from now on.
    SignedIn {
        /// The user.
        user_id: String,
        /// The session's token.
        token: Sensitive,
        /// The login-device token to send with this email's next sign-in.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        device: Option<String>,
        /// Keys set up now: the recovery key, for the user to write down (shown once, never
        /// stored).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recovery_key: Option<Sensitive>,
    },
    /// The sign-in needs its second step: [`Event::TwoStep`] with this challenge.
    TwoStep {
        /// The challenge.
        challenge: String,
    },
    /// [`Event::Unlock`]: whether the master key opened (no: ask for the password).
    Unlocked {
        /// Whether it did.
        unlocked: bool,
    },
    /// Signed out, the store cleared: drop this core.
    SignedOut,
    /// The password changed.
    PasswordChanged,
    /// [`Event::Methods`]: what the server offers.
    Methods {
        /// Anyone may sign up with a password.
        signup: bool,
        /// Sign-up needs an invitation (the invite-only note under the form); also while the
        /// server waits for its setup link.
        invite_only: bool,
        /// A forgotten password can be reset by email.
        reset: bool,
        /// Passkeys sign in, for this RP ID (the server is on https).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        passkey_rp_id: Option<String>,
        /// The server's Android app is the one on Google Play.
        #[serde(default)]
        android_play: bool,
    },
    /// [`Event::SignUpCode`] and [`Event::EmailCode`]: whether a code was mailed (no: this server
    /// can't mail, and the sign-up needs none).
    CodeSent {
        /// Whether it was.
        sent: bool,
    },
    /// [`Event::Invitation`]: the invitation, or none when its link no longer works.
    Invitation {
        /// It.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        invitation: Option<InvitationPreview>,
    },
    /// [`Event::EmailStatus`]: whether the account's address is confirmed.
    EmailStatus {
        /// Whether it is.
        verified: bool,
    },
    /// [`Event::ConfirmEmail`]: the address is confirmed.
    EmailConfirmed,
    /// The sessions.
    Sessions {
        /// Them.
        sessions: Vec<SessionInfo>,
    },
    /// Sessions ended.
    Revoked {
        /// How many.
        ended: u64,
    },
    /// The account is gone and the store cleared: drop this core.
    Deleted,
    /// It failed; nothing of it stayed, unless the code says so.
    Failed(Failure),
}

/// The account's notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AccountOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
    /// What a flow told developers (`console.warn`: never content or keys).
    Warn {
        /// The message.
        message: String,
    },
}

/// A sign-in waiting for its second step: the keys it derived, kept until [`Event::TwoStep`]
/// with its challenge.
struct PendingLogin {
    challenge: String,
    keys: AllLoginKeys,
    device: Option<String>,
}

/// The account feature's own state: a sign-in waiting for its second step. Not in the model,
/// since it holds keys.
#[derive(Default)]
pub struct State {
    pending: Rc<RefCell<Option<PendingLogin>>>,
}

impl std::fmt::Debug for State {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("State")
            .field("pending", &self.pending.borrow().is_some())
            .finish()
    }
}

/// The core's random stream as the kernel's [`Random`].
struct Rng(Rc<RefCell<Stream>>);

impl Random for Rng {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.borrow_mut().fill(dest);
    }
}

/// What a flow works with.
struct Ctx {
    api: Api,
    meta: DeviceMeta,
    rng: Rng,
    master_key: Rc<RefCell<Option<Key>>>,
    pending: Rc<RefCell<Option<PendingLogin>>>,
    /// The engine's gate and slot ([`Host::engine_handle`]): signing out stops it.
    engine: (Gate, Rc<RefCell<Option<Rc<Engine>>>>),
}

/// Handles an event: starts its flow on the host's executor and runs it as far as it goes.
pub fn update(state: &State, host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    let bridge = host.bridge();
    let Some(random) = host.random() else {
        let result = Outcome::Failed(Failure::code("no_secrets"));
        fx.tell(Effect::Account(AccountOp::Done { call, result }));
        return;
    };
    let ctx = Ctx {
        api: Api::new(Rc::clone(&bridge)),
        meta: DeviceMeta(HostStorage(Rc::clone(&bridge))),
        rng: Rng(random),
        master_key: host.master_key(),
        pending: Rc::clone(&state.pending),
        engine: host.engine_handle(),
    };
    host.spawn_task(async move {
        let mut ctx = ctx;
        let result = run(&mut ctx, event).await.unwrap_or_else(Outcome::Failed);
        for message in ctx.api.warnings.take() {
            bridge.tell(Effect::Account(AccountOp::Warn { message }));
        }
        bridge.tell(Effect::Account(AccountOp::Done { call, result }));
    });
    host.run_tasks(fx);
}

async fn run(ctx: &mut Ctx, event: Event) -> Result<Outcome, Failure> {
    match event {
        Event::SignUp {
            email,
            password,
            locale,
            invite,
            code,
            ..
        } => sign_up(ctx, &email, &password, locale, invite, code).await,
        Event::SignIn {
            email,
            password,
            device,
            ..
        } => sign_in(ctx, &email, &password, device).await,
        Event::TwoStep {
            challenge, code, ..
        } => two_step(ctx, &challenge, &code).await,
        Event::Unlock { user_id, .. } => unlock(ctx, &user_id).await,
        Event::SignOut { force, .. } => sign_out(ctx, force).await,
        Event::ChangePassword {
            email,
            current,
            next,
            ..
        } => change_password(ctx, &email, &current, &next).await,
        Event::Methods { .. } => {
            let json = ctx.api.ok(Method::Get, "/auth/methods", None).await?;
            let flag = |k: &str| json.get(k).and_then(Value::as_bool).unwrap_or(false);
            Ok(Outcome::Methods {
                signup: flag("signup"),
                invite_only: flag("inviteOnly"),
                reset: flag("reset"),
                passkey_rp_id: json
                    .get("passkeyRpId")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                android_play: flag("androidPlay"),
            })
        }
        Event::SignUpCode {
            email,
            locale,
            invite,
            ..
        } => {
            let mut body = Map::new();
            body.insert("email".to_owned(), Value::String(email));
            if let Some(locale) = locale {
                body.insert("locale".to_owned(), Value::String(locale));
            }
            if let Some(invite) = invite {
                body.insert("invite".to_owned(), Value::String(invite));
            }
            let body = Value::Object(body);
            match ctx
                .api
                .fetch(Method::Post, "/auth/signup/code", Some(&body))
                .await?
            {
                (204 | 200, _) => Ok(Outcome::CodeSent { sent: true }),
                // No mail on this server: no code needed.
                (404, _) => Ok(Outcome::CodeSent { sent: false }),
                (status, json) => Err(Failure::of(status, &json)),
            }
        }
        Event::Invitation { token, .. } => {
            // In the body, not the URL: a token in a query lands in a proxy's access log.
            let body = serde_json::json!({ "token": token });
            match ctx
                .api
                .fetch(Method::Post, "/auth/invitation", Some(&body))
                .await?
            {
                // Unknown, used up, or a mangled link (400): it doesn't work.
                (400 | 404, _) => Ok(Outcome::Invitation { invitation: None }),
                (200..300, json) => {
                    let invitation =
                        serde_json::from_value(json).map_err(|_| Failure::code("bad_answer"))?;
                    Ok(Outcome::Invitation {
                        invitation: Some(invitation),
                    })
                }
                (status, json) => Err(Failure::of(status, &json)),
            }
        }
        Event::EmailStatus { .. } => {
            let me = ctx.api.ok(Method::Get, "/me", None).await?;
            let verified = me
                .get("emailVerified")
                .and_then(Value::as_bool)
                .ok_or_else(|| Failure::code("bad_answer"))?;
            Ok(Outcome::EmailStatus { verified })
        }
        Event::EmailCode {
            purpose,
            email,
            locale,
            ..
        } => {
            let mut body = Map::new();
            let purpose = match purpose {
                EmailCodePurpose::Confirm => "confirm",
                EmailCodePurpose::Change => "change",
            };
            body.insert("purpose".to_owned(), Value::String(purpose.to_owned()));
            if let Some(email) = email {
                body.insert("email".to_owned(), Value::String(email));
            }
            if let Some(locale) = locale {
                body.insert("locale".to_owned(), Value::String(locale));
            }
            let body = Value::Object(body);
            match ctx
                .api
                .fetch(Method::Post, "/auth/email/code", Some(&body))
                .await?
            {
                (204 | 200, _) => Ok(Outcome::CodeSent { sent: true }),
                // No mail on this server.
                (404, _) => Ok(Outcome::CodeSent { sent: false }),
                (status, json) => Err(Failure::of(status, &json)),
            }
        }
        Event::ConfirmEmail { code, .. } => {
            let body = serde_json::json!({ "code": code });
            match ctx
                .api
                .fetch(Method::Post, "/auth/email/confirm", Some(&body))
                .await?
            {
                (200..300, _) => Ok(Outcome::EmailConfirmed),
                // As the web's confirmEmail, which says more than "it failed" for a wrong or expired
                // code; also too many tries, which the app says as it does elsewhere.
                (status, json) => {
                    let failure = Failure::of(status, &json);
                    let known = matches!(
                        failure.code.as_str(),
                        "wrong_code" | "expired_code" | "too_many_attempts"
                    );
                    Err(if known {
                        failure
                    } else {
                        Failure {
                            code: "failed".to_owned(),
                            ..failure
                        }
                    })
                }
            }
        }
        Event::Sessions { .. } => {
            let json = ctx.api.ok(Method::Get, "/sessions", None).await?;
            let sessions = serde_json::from_value(json).map_err(|_| Failure::code("bad_answer"))?;
            Ok(Outcome::Sessions { sessions })
        }
        Event::RevokeSession { id, .. } => {
            ctx.api
                .ok(
                    Method::Delete,
                    &format!("/sessions/{}", encode_uri_component(&id)),
                    None,
                )
                .await?;
            Ok(Outcome::Revoked { ended: 1 })
        }
        Event::RevokeOtherSessions { .. } => {
            let json = ctx.api.ok(Method::Delete, "/sessions", None).await?;
            let ended = json.get("ended").and_then(Value::as_u64).unwrap_or(0);
            Ok(Outcome::Revoked { ended })
        }
        Event::DeleteAccount {
            email,
            password,
            lists,
            ..
        } => delete_account(ctx, &email, &password, &lists).await,
    }
}

pub(crate) fn key_failure(err: &KeyError) -> Failure {
    match err {
        KeyError::KdfMemory => Failure::code("kdf_memory"),
        KeyError::WrongPassphrase => Failure::code("wrong_password"),
        other => Failure {
            message: Some(other.to_string()),
            ..Failure::code("failed")
        },
    }
}

/// `loginParams(email)`: what the account's login keys are derived with. A server without the
/// route (404) has [`PARAMS_BEFORE`]; parameters weaker than `LOGIN_KDF` are refused
/// (`weak_params`), so a server can't make the client hash the password cheaper.
async fn login_params(api: &Api, email: &str) -> Result<LoginParams, Failure> {
    let body = json!({ "email": email });
    let (status, json) = api
        .fetch(Method::Post, "/auth/password/params", Some(&body))
        .await?;
    match status {
        404 => Ok(PARAMS_BEFORE),
        200..300 => checked_login_params(&json).ok_or_else(|| Failure::code("weak_params")),
        _ => Err(Failure::of(status, &json)),
    }
}

/// `newPasswordKeys`: a new password's keys on [`DEFAULT_KDF`] (an older server:
/// `LOGIN_KDF` with Ensydo's labels, all it knows; then no `kdf` is sent).
async fn new_password_keys(
    api: &Api,
    email: &str,
    password: &Password,
    params: &LoginParams,
) -> Result<(AllLoginKeys, bool), Failure> {
    if *params == PARAMS_BEFORE {
        let ensydo = LoginParams {
            labels: LoginLabels::Ensydo,
            ..PARAMS_BEFORE
        };
        let keys = api.login_keys(email, password, &ensydo, false).await?;
        return Ok((keys, false));
    }
    Ok((api.login_keys(email, password, params, true).await?, true))
}

fn insert(body: &mut Map<String, Value>, key: &str, value: Option<String>) {
    if let Some(v) = value {
        body.insert(key.to_owned(), Value::String(v));
    }
}

async fn sign_up(
    ctx: &mut Ctx,
    email: &str,
    password: &Password,
    locale: Option<String>,
    invite: Option<String>,
    code: Option<String>,
) -> Result<Outcome, Failure> {
    let params = login_params(&ctx.api, email).await?;
    let (keys, send_kdf) = new_password_keys(&ctx.api, email, password, &params).await?;
    let mut body = Map::new();
    body.insert("email".into(), email.into());
    body.insert("password".into(), keys.now.auth_key.clone().into());
    body.insert("app".into(), true.into());
    if send_kdf {
        let kdf = serde_json::to_value(keys.kdf).map_err(|_| Failure::code("encode"))?;
        body.insert("kdf".into(), kdf);
    }
    insert(&mut body, "locale", locale);
    insert(&mut body, "invite", invite);
    insert(&mut body, "code", code);
    let answer = ctx
        .api
        .ok(
            Method::Post,
            "/auth/password/signup",
            Some(&Value::Object(body)),
        )
        .await?;
    signed_in(ctx, keys, None, &answer).await
}

async fn sign_in(
    ctx: &mut Ctx,
    email: &str,
    password: &Password,
    device: Option<String>,
) -> Result<Outcome, Failure> {
    let mut params = login_params(&ctx.api, email).await?;
    for attempt in 0..2 {
        let keys = ctx.api.login_keys(email, password, &params, false).await?;
        let mut body = Map::new();
        body.insert("email".into(), email.into());
        body.insert("password".into(), keys.now.auth_key.clone().into());
        body.insert("app".into(), true.into());
        insert(
            &mut body,
            "oldPassword",
            keys.old.as_ref().map(|o| o.auth_key.clone()),
        );
        insert(&mut body, "device", device.clone());
        let (status, json) = ctx
            .api
            .fetch(
                Method::Post,
                "/auth/password/login",
                Some(&Value::Object(body)),
            )
            .await?;
        if (200..300).contains(&status) {
            return signed_in(ctx, keys, device, &json).await;
        }
        let failure = Failure::of(status, &json);
        // The account's parameters may have changed since they were asked (strengthened on
        // another device): once more with the new ones.
        // A failing second ask leaves the first answer standing (the web's `passwordLogin`).
        if failure.code == "invalid_credentials"
            && attempt == 0
            && let Ok(now) = login_params(&ctx.api, email).await
            && now != params
        {
            params = now;
            continue;
        }
        return Err(failure);
    }
    Err(Failure::code("invalid_credentials"))
}

async fn two_step(ctx: &mut Ctx, challenge: &str, code: &Sensitive) -> Result<Outcome, Failure> {
    let taken = {
        let mut slot = ctx.pending.borrow_mut();
        match slot.as_ref() {
            Some(p) if p.challenge == challenge => slot.take(),
            _ => None,
        }
    };
    let Some(PendingLogin {
        challenge: _,
        keys,
        device,
    }) = taken
    else {
        return Err(Failure::code("no_sign_in"));
    };
    let body = json!({ "challenge": challenge, "code": &*code.0, "app": true });
    let fetched = ctx
        .api
        .fetch(Method::Post, "/auth/two-step", Some(&body))
        .await;
    let (status, json) = match fetched {
        Ok(answer) => answer,
        Err(failure) => {
            // Offline: the code may be sent again.
            *ctx.pending.borrow_mut() = Some(PendingLogin {
                challenge: challenge.to_owned(),
                keys,
                device,
            });
            return Err(failure);
        }
    };
    if !(200..300).contains(&status) {
        let mut failure = Failure::of(status, &json);
        if status == 400 && failure.code != "expired" {
            failure.code = "wrong_code".to_owned();
        }
        if failure.code != "expired" {
            // A wrong code may be typed again.
            *ctx.pending.borrow_mut() = Some(PendingLogin {
                challenge: challenge.to_owned(),
                keys,
                device,
            });
        }
        return Err(failure);
    }
    signed_in(ctx, keys, device, &json).await
}

/// After the server took the login: the second step, or the session, the user, the master key
/// (set up on first use) and the device binding.
async fn signed_in(
    ctx: &mut Ctx,
    keys: AllLoginKeys,
    device: Option<String>,
    answer: &Value,
) -> Result<Outcome, Failure> {
    let text = |key: &str| answer.get(key).and_then(Value::as_str).map(str::to_owned);
    if let Some(challenge) = text("twoStep") {
        *ctx.pending.borrow_mut() = Some(PendingLogin {
            challenge: challenge.clone(),
            keys,
            device,
        });
        return Ok(Outcome::TwoStep { challenge });
    }
    let Some(token) = text("token") else {
        return Err(Failure::code("bad_answer"));
    };
    let token = Sensitive(Zeroizing::new(token));
    let device = text("device").or(device);
    ctx.api.sign_in(&token.0);
    match open_session(ctx, keys).await {
        Ok((user_id, recovery_key)) => Ok(Outcome::SignedIn {
            user_id,
            token,
            device,
            recovery_key,
        }),
        Err(failure) => {
            // The server made a session this device won't use: end it rather than leave it.
            if let Err(e) = ctx.api.ok(Method::Post, "/auth/logout", None).await {
                ctx.api
                    .warnings
                    .borrow_mut()
                    .push(format!("logout: {}", e.code));
            }
            Err(failure)
        }
    }
}

/// The signed-in part of [`signed_in`]: the user, the master key (set up on first use) and the
/// device binding.
async fn open_session(
    ctx: &mut Ctx,
    keys: AllLoginKeys,
) -> Result<(String, Option<Sensitive>), Failure> {
    let me = ctx.api.ok(Method::Get, "/me", None).await?;
    let Some(user_id) = me.get("id").and_then(Value::as_str).map(str::to_owned) else {
        return Err(Failure::code("bad_answer"));
    };
    let wrap = LoginWrapKeys {
        wrap_key: keys.now.wrap_key.as_slice(),
        kdf: &keys.kdf,
        old_wrap_key: keys.old.as_ref().map(|o| o.wrap_key.as_slice()),
    };
    let opened = open_password_keys(&mut ctx.rng, &ctx.api, &wrap)
        .await
        .map_err(|e| match e {
            ensydo_kernel::account::AccountError::NotPasswordAccount => {
                Failure::code("not_password_account")
            }
            ensydo_kernel::account::AccountError::KeysConflict => Failure::code("keys_conflict"),
            ensydo_kernel::account::AccountError::Engine(e) => Failure::from_engine(&e),
            other => Failure {
                message: Some(other.to_string()),
                ..Failure::code("failed")
            },
        })?;
    bind_device(
        &mut ctx.rng,
        &ctx.meta,
        &ctx.api,
        &user_id,
        &opened.master_key,
    )
    .await
    .map_err(|e| Failure::from_engine(&e))?;
    keep_master_key(ctx, &opened.master_key)?;
    let recovery_key = opened
        .recovery_key
        .map(|k| Sensitive(Zeroizing::new(k.to_string())));
    Ok((user_id, recovery_key))
}

fn keep_master_key(ctx: &Ctx, master_key: &[u8]) -> Result<(), Failure> {
    let key: [u8; 32] = master_key
        .try_into()
        .map_err(|_| Failure::code("bad_key"))?;
    *ctx.master_key.borrow_mut() = Some(Zeroizing::new(key));
    Ok(())
}

async fn unlock(ctx: &mut Ctx, user_id: &str) -> Result<Outcome, Failure> {
    let on_device = unlock_on_device(&mut ctx.rng, &ctx.meta, user_id)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let key = match on_device {
        Some(key) => Some(key),
        None => unlock_from_session(
            &mut ctx.rng,
            &ctx.meta,
            &ctx.api,
            user_id,
            None::<std::future::Ready<_>>,
        )
        .await
        .map_err(|e| Failure::from_engine(&e))?,
    };
    match key {
        Some(key) => {
            keep_master_key(ctx, &key)?;
            Ok(Outcome::Unlocked { unlocked: true })
        }
        None => Ok(Outcome::Unlocked { unlocked: false }),
    }
}

/// Forgets the account on this device: the store, the master key, a pending sign-in. The
/// server already let go of it, so a store that can't be cleared is a warning, not a failure.
async fn clear(ctx: &Ctx) {
    *ctx.master_key.borrow_mut() = None;
    *ctx.pending.borrow_mut() = None;
    if let Err(e) = ctx.meta.0.clear().await {
        let failure = Failure::from_engine(&e.into());
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("clear: {}", failure.code));
    }
}

/// The engine once it's open (it may be opening), or `None`.
async fn open_engine(ctx: &Ctx) -> Option<Rc<Engine>> {
    let (opened, slot) = &ctx.engine;
    opened.wait().await;
    slot.borrow().clone()
}

/// Stops the engine: no call reaches it from now on, and its copy of the master key goes with
/// the last call still running (`SyncEngine.stop`).
fn stop_engine(ctx: &Ctx) {
    ctx.engine.1.borrow_mut().take();
}

/// The web's `end`: sync, refuse while changes haven't reached the server (unless `force`),
/// stop the engine, end the session, forget the account here.
async fn sign_out(ctx: &mut Ctx, force: bool) -> Result<Outcome, Failure> {
    if let Some(engine) = open_engine(ctx).await
        && let Err(e) = engine.sync().await
    {
        let failure = Failure::from_engine(&e);
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("sync: {}", failure.code));
    }
    if !force {
        let dirty = ctx
            .meta
            .0
            .dirty()
            .await
            .map_err(|e| Failure::from_engine(&e.into()))?;
        if !dirty.is_empty() {
            return Err(Failure {
                message: Some(format!(
                    "{} records haven't reached the server",
                    dirty.len()
                )),
                count: Some(dirty.len() as u64),
                ..Failure::code("unsynced")
            });
        }
    }
    stop_engine(ctx);
    // A session the server can't end now ends when it expires; the device forgets it anyway.
    if let Err(failure) = ctx.api.ok(Method::Post, "/auth/logout", None).await {
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("logout: {}", failure.code));
    }
    clear(ctx).await;
    Ok(Outcome::SignedOut)
}

async fn change_password(
    ctx: &mut Ctx,
    email: &str,
    current: &Password,
    next: &Password,
) -> Result<Outcome, Failure> {
    let params = login_params(&ctx.api, email).await?;
    let old = ctx.api.login_keys(email, current, &params, false).await?;
    let (fresh, send_kdf) = new_password_keys(&ctx.api, email, next, &params).await?;
    for _ in 0..2 {
        let stored = {
            use ensydo_kernel::account::AccountApi as _;
            ctx.api
                .get_keys()
                .await
                .map_err(|e| Failure::from_engine(&e))?
        };
        let master_key = ctx.master_key.borrow().clone();
        // Without the master key the login slot can't follow the password: the new password
        // would sign in but no longer open the data. Unlock first.
        if master_key.is_none() && stored.as_ref().is_some_and(|s| uses_login_key(&s.blob)) {
            return Err(Failure::code("locked"));
        }
        let keys = match (stored, master_key) {
            (Some(stored), Some(master_key)) if uses_login_key(&stored.blob) => {
                let slot = wrap_with_login_key(
                    &mut ctx.rng,
                    master_key.as_slice(),
                    fresh.now.wrap_key.as_slice(),
                    &fresh.kdf,
                )
                .map_err(|e| key_failure(&e))?;
                let blob = KeyBlob {
                    passphrase: UnlockSlot::Login(slot),
                    ..stored.blob
                };
                Some(json!({ "blob": blob, "rev": stored.rev }))
            }
            _ => None,
        };
        let mut body = Map::new();
        body.insert("current".into(), old.now.auth_key.clone().into());
        body.insert("password".into(), fresh.now.auth_key.clone().into());
        if let Some(keys) = keys {
            body.insert("keys".into(), keys);
        }
        if send_kdf {
            let kdf = serde_json::to_value(fresh.kdf).map_err(|_| Failure::code("encode"))?;
            body.insert("kdf".into(), kdf);
        }
        insert(
            &mut body,
            "oldCurrent",
            old.old.as_ref().map(|o| o.auth_key.clone()),
        );
        let (status, json) = ctx
            .api
            .fetch(
                Method::Post,
                "/auth/password/change",
                Some(&Value::Object(body)),
            )
            .await?;
        match status {
            // Another device changed the keys meanwhile: once more.
            409 => {}
            200..300 => return Ok(Outcome::PasswordChanged),
            _ => return Err(Failure::of(status, &json)),
        }
    }
    Err(Failure::code("conflict"))
}

async fn delete_account(
    ctx: &mut Ctx,
    email: &str,
    password: &Password,
    lists: &[Handover],
) -> Result<Outcome, Failure> {
    let params = login_params(&ctx.api, email).await?;
    let keys = ctx.api.login_keys(email, password, &params, false).await?;
    let mut body = Map::new();
    body.insert("password".into(), keys.now.auth_key.clone().into());
    insert(
        &mut body,
        "oldPassword",
        keys.old.as_ref().map(|o| o.auth_key.clone()),
    );
    let lists = serde_json::to_value(lists).map_err(|_| Failure::code("encode"))?;
    body.insert("lists".into(), lists);
    ctx.api
        .ok(Method::Post, "/me/delete", Some(&Value::Object(body)))
        .await?;
    // The account is gone: nothing left to sync.
    open_engine(ctx).await;
    stop_engine(ctx);
    clear(ctx).await;
    Ok(Outcome::Deleted)
}
