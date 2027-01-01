//! The account flows: signing up and in (two-step too), unlocking on a cold start, signing out,
//! changing and resetting the password, the sessions and deleting the account, and what a
//! sign-up asks first (the server's methods, the emailed code, an invitation). Mirrors the web's
//! `api.ts` (`passwordLogin`, `loginParams`, `changePassword`, `twoStepLogin`, `getAuthMethods`,
//! `requestSignupCode`, `previewInvitation`, `forgotPassword`, `checkPasswordReset`,
//! `resetPassword`) and `app/account.svelte.ts` (`unlock`, `changePassword`), `app.svelte.ts`
//! (`logout`, `deleteAccount`), `ResetPassword.svelte` and `DeviceList.svelte`, on the kernel's
//! `account.rs` and `keys.rs`.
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
mod backup;
#[cfg(feature = "screens")]
pub mod device_link;
#[cfg(feature = "screens")]
pub mod devices;
#[cfg(feature = "screens")]
pub mod handoff;
#[cfg(feature = "screens")]
pub mod instance;
#[cfg(feature = "screens")]
pub mod join_link;
#[cfg(feature = "screens")]
pub mod local_move;
#[cfg(feature = "screens")]
pub mod passkeys;
#[cfg(feature = "screens")]
mod recover;
#[cfg(feature = "screens")]
mod recovery;
#[cfg(feature = "screens")]
pub mod recovery_check;
#[cfg(feature = "screens")]
pub mod reset_link;
#[cfg(feature = "screens")]
pub mod two_step;

#[cfg(feature = "screens")]
pub use self::recover::RecoverReason;

use std::cell::RefCell;
use std::rc::Rc;

#[cfg(feature = "screens")]
use ensydo_kernel::account::AccountApi;
use ensydo_kernel::account::{
    DEVICE_COPY, LoginWrapKeys, Meta, STORE_OWNER, bind_device, bind_local, is_bound,
    open_password_keys, unbind_device, unlock_from_session, unlock_on_device, was_bound,
};
use ensydo_kernel::keys::{
    KeyError, PARAMS_BEFORE, checked_login_params, generate_key, unwrap_recovery_slot,
    uses_login_key, wrap_with_login_key,
};
#[cfg(feature = "screens")]
use ensydo_kernel::keys::{acceptable_login_kdf, login_slot_kdf, same_kdf};
use ensydo_kernel::legacy_labels::AllLoginKeys;
#[cfg(feature = "screens")]
use ensydo_kernel::legacy_labels::login_slot_params;
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::unsynced_changes;
use ensydo_kernel::sync::gate::Gate;
use ensydo_kernel::sync::storage::StorageAdapter;
use ensydo_kernel::sync::transport::Method;
#[cfg(feature = "screens")]
use ensydo_kernel::sync::transport::encode_uri_component;
use ensydo_types::js::Num;
use ensydo_types::keys::{KeyBlob, LoginLabels, LoginParams, RecoverySlot, UnlockSlot};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use self::api::{Api, DeviceMeta, Failure};
use crate::boundary::Effect;
use crate::feature::Effects;
use crate::features::sync::host::HostStorage;
use crate::features::sync::random::Stream;
use crate::features::sync::{Engine, Host};

/// A password (or another secret the user brings: a recovery key, a reset link's token), as it
/// came in: never written out (a trace holds `""`), never in `Debug`.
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
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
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
    /// Local mode's Get started, without an account or a server (the web's local profile): makes
    /// the profile's master key and keeps it on this device, then ends as an unlock does. A
    /// store that already holds a master key keeps it: it's opened, never replaced.
    StartLocal {
        /// The time.
        now: i64,
        /// The profile's user id, a random UUID the shell made and keeps.
        user_id: String,
        /// Only the key the store holds: an unbound store is `not_bound`, never given a new key
        /// (a profile opened as it is while its Start syncing's kept move can't be read).
        #[cfg(feature = "screens")]
        #[serde(default)]
        kept: bool,
    },
    /// Local mode's Delete everything (the web's `deleteLocal`): no server to sync with or to
    /// tell, so the engine stops and the store is cleared at once; ends as a sign-out does.
    DeleteLocal {
        /// The time.
        now: i64,
    },
    /// The server ended the session (a sync answered with 401), or the key doesn't open here any
    /// more: this device's copy of the master key goes, as in the web's sync loop (`unbindDevice`),
    /// and the store says whose it is ([`STORE_OWNER`]), so that only the same account's next
    /// sign-in takes its records over, unsynced ones among them. Nothing else is touched and no
    /// server is asked. Ends with [`Outcome::SignedOut`]; the shell then closes the core, which
    /// lets writes still running end. Never for a local profile: this is its only key.
    EndSession {
        /// The time.
        now: i64,
        /// The account whose session ended.
        #[serde(rename = "userId")]
        user_id: String,
    },
    /// Start syncing, first step (`sync.start`): the open local profile's data as a bundle for the
    /// shell to keep ([`Outcome::LocalPacked`], [`local_move`]).
    #[cfg(feature = "screens")]
    PackLocal {
        /// The time.
        now: i64,
        /// The shell takes the attachments along: their stored copies (`"<id>.local"`) stay on
        /// this device until [`crate::features::files::Event::MoveFiles`] has them in the
        /// account. Without it a profile that has any isn't packed (`files`).
        #[serde(default)]
        files: bool,
    },
    /// Start syncing, second step: clears the store for the account to come, once `bundle` (as
    /// the shell kept it, read back) holds all of the local profile's data, every record as it
    /// was packed; else it fails and nothing changes (`changed`: pack again; `busy`: a call was
    /// running on the engine, try again). Ends with [`Outcome::SignedOut`].
    #[cfg(feature = "screens")]
    LeaveLocal {
        /// The time.
        now: i64,
        /// The bundle.
        bundle: Sensitive,
    },
    /// The local profile again from its bundle, in a store bound to nothing (Keep using this
    /// device only, or a Start syncing given up): its key kept on this device
    /// ([`Outcome::LocalRestored`]); then the engine opens, and [`Event::AddLocal`] brings its
    /// records back.
    #[cfg(feature = "screens")]
    RestoreLocal {
        /// The time.
        now: i64,
        /// The bundle.
        bundle: Sensitive,
        /// What an Add cut short gave back ([`Outcome::LocalAdded`]'s `moved`): kept with the
        /// profile, so adding it to that account again makes no list twice.
        #[serde(default)]
        moved: Option<String>,
    },
    /// A bundle's records into the open engine ([`Outcome::LocalAdded`]): an account's (Add, or
    /// Start syncing's new account), or the profile's own again.
    #[cfg(feature = "screens")]
    AddLocal {
        /// The time.
        now: i64,
        /// The bundle.
        bundle: Sensitive,
        /// Into an account that has data of its own: its Inbox and Personal area take the
        /// profile's, its settings stay (Add); else everything comes as it was (a new account).
        #[serde(default)]
        join: bool,
        /// What an earlier Add into this account gave back ([`Outcome::LocalAdded`]'s `moved`),
        /// as the shell kept it.
        #[serde(default)]
        moved: Option<String>,
    },
    /// After an Add that wrote everything it could but the server didn't have all of it yet:
    /// whether it has now ([`Outcome::LocalAdded`]'s `synced`), without the bundle.
    #[cfg(feature = "screens")]
    CheckLocal {
        /// The time.
        now: i64,
        /// The profile whose tasks were added: only a store that has its Add answers (else
        /// `not_here`: cleared since, the shell adds the bundle again).
        from: String,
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
    /// Moves a password account to a new address (`EmailStatus.svelte`, `account.changeEmail`).
    /// Without a `code`: checks the password, then mails a code to the new address
    /// ([`Outcome::CodeSent`]); a server without mail needs none, so there the address changes at
    /// once. With the `code`: changes it ([`Outcome::EmailChanged`]). The address salts the login
    /// keys, so the login slot is wrapped again and sent along; the master key stays, and so do
    /// the other devices' sessions: they hear the address from [`Event::EmailStatus`]. Fails with `invalid_credentials`, `email_taken`,
    /// `same_email`, `wrong_code`, `expired_code`, ….
    #[cfg(feature = "screens")]
    ChangeEmail {
        /// The time.
        now: i64,
        /// The account's email.
        email: String,
        /// The new one.
        to: String,
        /// The account's password, which stays.
        password: Password,
        /// The code mailed to the new address.
        #[serde(default)]
        code: Option<Sensitive>,
        /// The language of the mails.
        #[serde(default)]
        locale: Option<String>,
    },
    /// Settings › Two-step sign-in: whether it's on (`GET /api/two-step`, the web's `getTwoStep`);
    /// [`Outcome::TwoStepInfo`].
    #[cfg(feature = "screens")]
    TwoStepInfo {
        /// The time.
        now: i64,
    },
    /// Starts setting two-step sign-in up (`startTwoStep`): [`Outcome::TwoStepSetup`], the secret
    /// for the authenticator app. Needs a recent sign-in (`reauth_required`: [`Self::ReauthPassword`]
    /// first, then again), as every change below.
    #[cfg(feature = "screens")]
    StartTwoStep {
        /// The time.
        now: i64,
    },
    /// The authenticator's first code turns it on (`confirmTwoStep`): [`Outcome::BackupCodes`];
    /// `wrong_code`, `too_many_attempts`.
    #[cfg(feature = "screens")]
    ConfirmTwoStep {
        /// The time.
        now: i64,
        /// The code.
        code: Sensitive,
    },
    /// New backup codes in place of the old (`newBackupCodes`): [`Outcome::BackupCodes`].
    #[cfg(feature = "screens")]
    NewBackupCodes {
        /// The time.
        now: i64,
    },
    /// Turns two-step sign-in off (`turnOffTwoStep`): [`Outcome::TwoStepOff`].
    #[cfg(feature = "screens")]
    TurnOffTwoStep {
        /// The time.
        now: i64,
    },
    /// "Confirm it's you" with the password (`ReauthDialog`'s `verifyPassword`): the session counts
    /// as freshly signed in for ten minutes; [`Outcome::Reauthed`], or `invalid_credentials`.
    #[cfg(feature = "screens")]
    ReauthPassword {
        /// The time.
        now: i64,
        /// The account's email.
        email: String,
        /// Its password.
        password: Password,
    },
    /// Makes a new recovery key (`account.newRecoveryKey`, KeySettings.svelte): the current
    /// password proves who it is (`POST /auth/password/verify`, the web's "Confirm it's you",
    /// which replacing the key blob needs) and must open the account's key blob to the master key
    /// in memory (`confirmSecret`: else `wrong_password`). The key is wrapped around the master
    /// key and kept, with the blob as it was checked, until [`Event::SaveRecoveryKey`]; the
    /// outcome holds it, to show (`locked` while locked).
    #[cfg(feature = "screens")]
    NewRecoveryKey {
        /// The time.
        now: i64,
        /// The account's email.
        email: String,
        /// The current password.
        current: Password,
    },
    /// Saves the key [`Event::NewRecoveryKey`] made, typed in again (`typed`: it must open the
    /// new slot, else `not_same`): its slot replaces the blob's (`replaceRecoverySlot`) unless
    /// another device changed the blob since it was checked (`keys_changed`; the old key still
    /// works). The recovery key checks start over ([`recovery_check::made_new`]).
    #[cfg(feature = "screens")]
    SaveRecoveryKey {
        /// The time.
        now: i64,
        /// The key typed in again.
        typed: Password,
    },
    /// The recovery key check (`account.checkRecoveryKey`, RecoveryCheckDialog.svelte): whether
    /// `typed` opens the account's recovery slot to the master key in memory. Changes nothing
    /// and sends nothing, except the check's schedule on a right answer
    /// ([`recovery_check::checked`]).
    #[cfg(feature = "screens")]
    CheckRecoveryKey {
        /// The time.
        now: i64,
        /// The key typed.
        typed: Password,
    },
    /// Whether the recovery key check is due now (`showRecoveryCheck`); the first time the
    /// account is seen, its schedule starts instead ([`recovery_check::start_from`]).
    #[cfg(feature = "screens")]
    RecoveryCheckDue {
        /// The time.
        now: i64,
    },
    /// The check's Not now, ✕ or I can't find it: it asks again in a week
    /// ([`recovery_check::later`]).
    #[cfg(feature = "screens")]
    RecoveryCheckLater {
        /// The time.
        now: i64,
    },
    /// A new recovery key for this local profile (`newLocalRecoveryKey`: turning on backups, or
    /// replacing the key shown before), kept until it's typed in again
    /// ([`Event::SaveRecoveryKey`], which keeps it on this device); the outcome holds it, to show.
    #[cfg(feature = "screens")]
    LocalRecoveryKey {
        /// The time.
        now: i64,
    },
    /// Whether this local profile's recovery key is known ([`Outcome::BackupState`]): its
    /// backups need it.
    #[cfg(feature = "screens")]
    BackupState {
        /// The time.
        now: i64,
    },
    /// Writes a backup's manifest and records into the shell's files `manifest` and `records`
    /// (replacing them), for the shell to zip in that order (`backup.json`, `records.msgpack`).
    /// The recovery slot is the local profile's (`local`: `no_recovery_key` until its key is
    /// known), else the account's key blob's.
    #[cfg(feature = "screens")]
    WriteBackup {
        /// The time.
        now: i64,
        /// A local profile.
        #[serde(default)]
        local: bool,
        /// The manifest's file.
        manifest: String,
        /// The records' file.
        records: String,
    },
    /// Local mode's first start from a backup whose entries the shell unzipped into `manifest`
    /// and `records` (`restoreLocal`): the backup's master key, opened with `recovery_key`,
    /// becomes the new profile's, kept on this device. Then the engine opens and
    /// [`Event::RestoreBackup`] puts the records in, before anything else is made.
    #[cfg(feature = "screens")]
    OpenBackup {
        /// The time.
        now: i64,
        /// The new profile's user id, a random UUID the shell made and keeps.
        user_id: String,
        /// The manifest's file.
        manifest: String,
        /// The records' file.
        records: String,
        /// The backup's recovery key.
        recovery_key: Password,
    },
    /// Merges a backup's records into this profile's data (`restoreInto`); only a backup of the
    /// same keys (`other_keys`).
    #[cfg(feature = "screens")]
    RestoreBackup {
        /// The time.
        now: i64,
        /// The manifest's file.
        manifest: String,
        /// The records' file.
        records: String,
        /// The backup's recovery key.
        recovery_key: Password,
        /// An account's data: synced at once (`restoreFrom`'s `synced`), so what the server had
        /// deleted for good is told apart ([`Outcome::Restored`]'s `in_drafts`).
        #[serde(default)]
        sync: bool,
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
        token: Sensitive,
    },
    /// Whether the account's address is confirmed (`GET /api/me`'s `emailVerified`: true also
    /// for an account without one, and an agent's); [`Outcome::EmailStatus`].
    EmailStatus {
        /// The time.
        now: i64,
    },
    /// Whether this server can email reminders to the account, and whether it does
    /// (`GET /api/me`'s `reminderEmails`, with the address and whether it's confirmed: the web's
    /// Settings › Notifications); [`Outcome::ReminderEmails`].
    #[cfg(feature = "screens")]
    ReminderEmails {
        /// The time.
        now: i64,
    },
    /// Reminder emails on or off (`PUT /api/me/reminder-emails`, the web's `setReminderEmails`),
    /// written in `locale` (`en` or `de`); [`Outcome::ReminderEmailsSet`]. `unavailable` (no mail
    /// here, or no address) and `unverified` fail with that code.
    #[cfg(feature = "screens")]
    SetReminderEmails {
        /// The time.
        now: i64,
        /// On or off.
        on: bool,
        /// The language the emails are written in: the app's.
        locale: String,
    },
    /// Whether this server collects diagnostics, and whether about this user (`GET /api/me`'s
    /// `telemetry`, Settings › Privacy's Send diagnostics); [`Outcome::Telemetry`].
    #[cfg(feature = "screens")]
    Telemetry {
        /// The time.
        now: i64,
    },
    /// Turns diagnostics about this user on or off (`PUT /api/me/telemetry`, the web's
    /// `setTelemetry`); [`Outcome::Telemetry`] with the choice.
    #[cfg(feature = "screens")]
    SetTelemetry {
        /// The time.
        now: i64,
        /// On or off.
        on: bool,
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
    #[cfg(feature = "screens")]
    Sessions {
        /// The time.
        now: i64,
    },
    /// Ends one session (`DELETE /api/sessions/:id`).
    #[cfg(feature = "screens")]
    RevokeSession {
        /// The time.
        now: i64,
        /// The session.
        id: String,
    },
    /// Ends every session but this one (`DELETE /api/sessions`).
    #[cfg(feature = "screens")]
    RevokeOtherSessions {
        /// The time.
        now: i64,
    },
    /// What the server says about itself for its privacy note (`GET /api/instance`, the web's
    /// `getInstanceInfo`).
    #[cfg(feature = "screens")]
    Instance {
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
    /// The user's own safety code (Settings › Profile, `settings_fingerprint`): what the people
    /// they share with compare to check it's them ([`safety_code`]). Needs the master key.
    SafetyCode {
        /// The time.
        now: i64,
    },
    /// Mails a link to reset a forgotten password (`POST /api/auth/password/forgot`, the web's
    /// `forgotPassword`): the same answer whether the address has an account. A server that
    /// can't mail fails with `unavailable`.
    ForgotPassword {
        /// The time.
        now: i64,
        /// The address.
        email: String,
        /// The language of the mail.
        #[serde(default)]
        locale: Option<String>,
    },
    /// What a reset link asks before the new password (`POST /api/auth/password/reset/check`,
    /// the web's `checkPasswordReset`): [`Outcome::ResetCheck`], or `invalid_token` for a link
    /// that doesn't work (any more). With `recovery_key` (an account with data) it also checks
    /// that key opens the data (`wrong_recovery_key`, `malformed_recovery_key`), as the web's
    /// key step does before asking for the password. The link stays usable.
    CheckReset {
        /// The time.
        now: i64,
        /// The link's token.
        token: Password,
        /// The link's address.
        email: String,
        /// The recovery key to check.
        #[serde(default)]
        recovery_key: Option<Password>,
    },
    /// Sets a new password with a reset link and signs in (`POST /api/auth/password/reset`, the
    /// web's `resetPassword`): ends as [`Outcome::SignedIn`], the master key unlocked for the
    /// engine's `Open`. An account with data keeps it with its `recovery_key` (the master key
    /// is wrapped with the new password here) or, with `start_over`, loses it and carries on
    /// empty under a new user id (the outcome then holds the new recovery key).
    ResetPassword {
        /// The time.
        now: i64,
        /// The link's token.
        token: Password,
        /// The link's address.
        email: String,
        /// The new password.
        password: Password,
        /// The recovery key, which opens the data.
        #[serde(default)]
        recovery_key: Option<Password>,
        /// Delete the data and start over empty.
        #[serde(default)]
        start_over: bool,
        /// The two-step code (or a backup code), when [`Outcome::ResetCheck`] said `two_step`.
        #[serde(default)]
        code: Option<Sensitive>,
        /// The data opens with the master key a passkey opened ([`Event::ResetPasskey`] for this
        /// link) instead of `recovery_key`.
        #[serde(default)]
        passkey: bool,
    },
    /// Signs in with a passkey and unlocks with its PRF output (`signInWithPasskey`,
    /// `openWithPasskey`; [`passkeys`]). A passkey that can't unlock fails
    /// `passkey_cant_unlock` (the password signs in instead); the ceremony's own failures are
    /// `cancelled`, `none` (no passkey here), `unknown_passkey`, `too_many_attempts`.
    #[cfg(feature = "screens")]
    PasskeySignIn {
        /// The time.
        now: i64,
        /// The host of the server the shell talks to: the only RP ID (or a parent domain of
        /// it) a ceremony may use ([`passkeys::rp_id_allowed`]).
        server_host: String,
        /// Only a passkey on this device, without a tap (none: `cancelled`).
        #[serde(default)]
        immediate: bool,
    },
    /// The account's passkeys ([`Outcome::Passkeys`]).
    #[cfg(feature = "screens")]
    Passkeys {
        /// The time.
        now: i64,
    },
    /// Registers a passkey (`addPasskey`); it unlocks too where its authenticator has PRF.
    /// `reauth_required` when the session must sign in again first ([`Event::ReauthPasskey`]).
    #[cfg(feature = "screens")]
    AddPasskey {
        /// The time.
        now: i64,
        /// The host of the server the shell talks to: the only RP ID (or a parent domain of
        /// it) a ceremony may use ([`passkeys::rp_id_allowed`]).
        server_host: String,
    },
    /// Makes a passkey that only signs in unlock too (`enablePasskeyUnlock`).
    #[cfg(feature = "screens")]
    EnablePasskeyUnlock {
        /// The time.
        now: i64,
        /// The host of the server the shell talks to: the only RP ID (or a parent domain of
        /// it) a ceremony may use ([`passkeys::rp_id_allowed`]).
        server_host: String,
        /// The passkey.
        id: String,
    },
    /// Removes a passkey (`removePasskey`).
    #[cfg(feature = "screens")]
    RemovePasskey {
        /// The time.
        now: i64,
        /// The passkey.
        id: String,
    },
    /// Proves who the user is with one of their passkeys, before a sign-in change
    /// (`reauthWithPasskey`): [`Outcome::Reauthed`], or `none` without a passkey.
    #[cfg(feature = "screens")]
    ReauthPasskey {
        /// The time.
        now: i64,
        /// The host of the server the shell talks to: the only RP ID (or a parent domain of
        /// it) a ceremony may use ([`passkeys::rp_id_allowed`]).
        server_host: String,
    },
    /// A password reset's data opened with a passkey instead of the recovery key
    /// (`ResetPassword.svelte`'s `usePasskey`): [`Outcome::ResetPasskeyOpened`], then
    /// [`Event::ResetPassword`] with `passkey`. `passkey_cant_unlock`, `wrong_passkey`.
    #[cfg(feature = "screens")]
    ResetPasskey {
        /// The time.
        now: i64,
        /// The host of the server the shell talks to: the only RP ID (or a parent domain of
        /// it) a ceremony may use ([`passkeys::rp_id_allowed`]).
        server_host: String,
        /// The link's token.
        token: Password,
        /// The link's address.
        email: String,
    },
    /// The reset went back from a passkey's opened data (`ResetPassword.svelte`'s step back):
    /// the master key [`Event::ResetPasskey`] held goes. [`Outcome::ResetPasskeyForgotten`].
    #[cfg(feature = "screens")]
    ForgetResetPasskey {
        /// The time.
        now: i64,
    },
    /// A sign-in whose password doesn't open the data ([`Outcome::NeedsRecoveryKey`]): the
    /// recovery key opens it, and the password unlocks from then on (the web's `recover`). Ends
    /// as the sign-in would have; a wrong key may be typed again.
    #[cfg(feature = "screens")]
    UnlockWithRecoveryKey {
        /// The time.
        now: i64,
        /// The recovery key.
        recovery_key: Password,
    },
    /// Puts aside a sign-in that waits for its recovery key or its second step: its session on
    /// the server ends.
    #[cfg(feature = "screens")]
    DropSignIn {
        /// The time.
        now: i64,
    },
    /// Hands the master key to a new device whose link this device was opened with
    /// (`approveLink`; `device_link::device_link` reads the link): [`Outcome::LinkApproved`].
    /// A link on another server than this device's account is refused (`other_server`): its device
    /// can't be one of this account's.
    #[cfg(feature = "screens")]
    ApproveLink {
        /// The time.
        now: i64,
        /// The server the link is on (its origin).
        server: String,
        /// The server this device's account is on (the shell's session).
        home: String,
        /// The link's id.
        id: String,
        /// The hash of the new device's key.
        key_hash: String,
        /// The link's secret (none from builds before device link v3).
        #[serde(default)]
        secret: Option<Password>,
    },
    /// A sign-in waiting for its recovery key asks an unlocked device instead (`openLink`): a new
    /// link on `server`, [`Outcome::LinkAsked`]; then [`Event::CheckLink`] until it's answered.
    #[cfg(feature = "screens")]
    AskLink {
        /// The time.
        now: i64,
        /// The server the sign-in went to (the link's origin).
        server: String,
    },
    /// Whether the unlocked device answered the link: [`Outcome::LinkWaiting`], or signed in.
    #[cfg(feature = "screens")]
    CheckLink {
        /// The time.
        now: i64,
    },
    /// The link asked with goes; the sign-in keeps waiting for its recovery key.
    #[cfg(feature = "screens")]
    DropLink {
        /// The time.
        now: i64,
    },
    /// The sign-in's "Continue with the browser" (`startHandoff`): a fresh login secret and
    /// device link key, kept here, and [`Outcome::HandoffAsked`] with the page for the system
    /// browser on `server`. One asked before is dropped.
    #[cfg(feature = "screens")]
    StartHandoff {
        /// The time.
        now: i64,
        /// The server to sign in to.
        server: String,
        /// The app's ID on the phone (Android's `packageName`): it decides how the browser
        /// sends it back ([`handoff::ANDROID_PACKAGE`]).
        package: String,
    },
    /// The browser sent the app back (`finishLogin`, [`handoff::login_redirect`]): the session
    /// and the master key it handed over, [`Outcome::HandedOver`].
    #[cfg(feature = "screens")]
    FinishHandoff {
        /// The time.
        now: i64,
        /// The redirect's URL (its one-time code: never logged).
        url: Sensitive,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::SignUp { now, .. }
            | Self::SignIn { now, .. }
            | Self::TwoStep { now, .. }
            | Self::Unlock { now, .. }
            | Self::StartLocal { now, .. }
            | Self::DeleteLocal { now }
            | Self::EndSession { now, .. }
            | Self::SignOut { now, .. }
            | Self::ChangePassword { now, .. }
            | Self::Methods { now }
            | Self::SignUpCode { now, .. }
            | Self::Invitation { now, .. }
            | Self::EmailStatus { now }
            | Self::EmailCode { now, .. }
            | Self::ConfirmEmail { now, .. }
            | Self::DeleteAccount { now, .. }
            | Self::SafetyCode { now }
            | Self::ForgotPassword { now, .. }
            | Self::CheckReset { now, .. }
            | Self::ResetPassword { now, .. } => *now,
            #[cfg(feature = "screens")]
            Self::PasskeySignIn { now, .. }
            | Self::Passkeys { now }
            | Self::AddPasskey { now, .. }
            | Self::EnablePasskeyUnlock { now, .. }
            | Self::RemovePasskey { now, .. }
            | Self::ReauthPasskey { now, .. }
            | Self::ResetPasskey { now, .. }
            | Self::TwoStepInfo { now, .. }
            | Self::StartTwoStep { now, .. }
            | Self::ConfirmTwoStep { now, .. }
            | Self::NewBackupCodes { now, .. }
            | Self::TurnOffTwoStep { now, .. }
            | Self::ReauthPassword { now, .. }
            | Self::ChangeEmail { now, .. }
            | Self::ReminderEmails { now, .. }
            | Self::SetReminderEmails { now, .. }
            | Self::Sessions { now, .. }
            | Self::RevokeSession { now, .. }
            | Self::RevokeOtherSessions { now, .. }
            | Self::Instance { now, .. }
            | Self::Telemetry { now }
            | Self::SetTelemetry { now, .. }
            | Self::ForgetResetPasskey { now } => *now,
            #[cfg(feature = "screens")]
            Self::UnlockWithRecoveryKey { now, .. }
            | Self::DropSignIn { now }
            | Self::ApproveLink { now, .. }
            | Self::AskLink { now, .. }
            | Self::CheckLink { now }
            | Self::DropLink { now }
            | Self::StartHandoff { now, .. }
            | Self::FinishHandoff { now, .. } => *now,
            #[cfg(feature = "screens")]
            Self::NewRecoveryKey { now, .. }
            | Self::SaveRecoveryKey { now, .. }
            | Self::CheckRecoveryKey { now, .. }
            | Self::RecoveryCheckDue { now }
            | Self::RecoveryCheckLater { now }
            | Self::LocalRecoveryKey { now }
            | Self::BackupState { now }
            | Self::WriteBackup { now, .. }
            | Self::OpenBackup { now, .. }
            | Self::RestoreBackup { now, .. } => *now,
            #[cfg(feature = "screens")]
            Self::PackLocal { now, .. }
            | Self::LeaveLocal { now, .. }
            | Self::RestoreLocal { now, .. }
            | Self::AddLocal { now, .. }
            | Self::CheckLocal { now, .. } => *now,
        }
    }

    /// The call this event answers as ([`AccountOp::Done`]'s `call`).
    #[must_use]
    pub fn call(&self) -> Call {
        match self {
            Self::SignUp { .. } => Call::SignUp,
            Self::SignIn { .. } => Call::SignIn,
            Self::TwoStep { .. } => Call::TwoStep,
            Self::Unlock { .. } => Call::Unlock,
            Self::StartLocal { .. } => Call::StartLocal,
            Self::DeleteLocal { .. } => Call::DeleteLocal,
            Self::EndSession { .. } => Call::EndSession,
            #[cfg(feature = "screens")]
            Self::PackLocal { .. } => Call::PackLocal,
            #[cfg(feature = "screens")]
            Self::LeaveLocal { .. } => Call::LeaveLocal,
            #[cfg(feature = "screens")]
            Self::RestoreLocal { .. } => Call::RestoreLocal,
            #[cfg(feature = "screens")]
            Self::AddLocal { .. } => Call::AddLocal,
            #[cfg(feature = "screens")]
            Self::CheckLocal { .. } => Call::CheckLocal,
            Self::SignOut { .. } => Call::SignOut,
            Self::ChangePassword { .. } => Call::ChangePassword,
            #[cfg(feature = "screens")]
            Self::ChangeEmail { .. } => Call::ChangeEmail,
            #[cfg(feature = "screens")]
            Self::TwoStepInfo { .. } => Call::TwoStepInfo,
            #[cfg(feature = "screens")]
            Self::StartTwoStep { .. } => Call::StartTwoStep,
            #[cfg(feature = "screens")]
            Self::ConfirmTwoStep { .. } => Call::ConfirmTwoStep,
            #[cfg(feature = "screens")]
            Self::NewBackupCodes { .. } => Call::NewBackupCodes,
            #[cfg(feature = "screens")]
            Self::TurnOffTwoStep { .. } => Call::TurnOffTwoStep,
            #[cfg(feature = "screens")]
            Self::ReauthPassword { .. } => Call::ReauthPassword,
            #[cfg(feature = "screens")]
            Self::NewRecoveryKey { .. } => Call::NewRecoveryKey,
            #[cfg(feature = "screens")]
            Self::SaveRecoveryKey { .. } => Call::SaveRecoveryKey,
            #[cfg(feature = "screens")]
            Self::CheckRecoveryKey { .. } => Call::CheckRecoveryKey,
            #[cfg(feature = "screens")]
            Self::RecoveryCheckDue { .. } => Call::RecoveryCheckDue,
            #[cfg(feature = "screens")]
            Self::RecoveryCheckLater { .. } => Call::RecoveryCheckLater,
            #[cfg(feature = "screens")]
            Self::LocalRecoveryKey { .. } => Call::LocalRecoveryKey,
            #[cfg(feature = "screens")]
            Self::BackupState { .. } => Call::BackupState,
            #[cfg(feature = "screens")]
            Self::WriteBackup { .. } => Call::WriteBackup,
            #[cfg(feature = "screens")]
            Self::OpenBackup { .. } => Call::OpenBackup,
            #[cfg(feature = "screens")]
            Self::RestoreBackup { .. } => Call::RestoreBackup,
            Self::Methods { .. } => Call::Methods,
            Self::SignUpCode { .. } => Call::SignUpCode,
            Self::Invitation { .. } => Call::Invitation,
            Self::EmailStatus { .. } => Call::EmailStatus,
            #[cfg(feature = "screens")]
            Self::ReminderEmails { .. } => Call::ReminderEmails,
            #[cfg(feature = "screens")]
            Self::SetReminderEmails { .. } => Call::SetReminderEmails,
            #[cfg(feature = "screens")]
            Self::Telemetry { .. } => Call::Telemetry,
            #[cfg(feature = "screens")]
            Self::SetTelemetry { .. } => Call::SetTelemetry,
            Self::EmailCode { .. } => Call::EmailCode,
            Self::ConfirmEmail { .. } => Call::ConfirmEmail,
            #[cfg(feature = "screens")]
            Self::Sessions { .. } => Call::Sessions,
            #[cfg(feature = "screens")]
            Self::RevokeSession { id, .. } => Call::RevokeSession { id: id.clone() },
            #[cfg(feature = "screens")]
            Self::RevokeOtherSessions { .. } => Call::RevokeOtherSessions,
            #[cfg(feature = "screens")]
            Self::Instance { .. } => Call::Instance,
            Self::DeleteAccount { .. } => Call::DeleteAccount,
            Self::SafetyCode { .. } => Call::SafetyCode,
            Self::ForgotPassword { .. } => Call::ForgotPassword,
            Self::CheckReset { .. } => Call::CheckReset,
            Self::ResetPassword { .. } => Call::ResetPassword,
            #[cfg(feature = "screens")]
            Self::PasskeySignIn { .. } => Call::PasskeySignIn,
            #[cfg(feature = "screens")]
            Self::Passkeys { .. } => Call::Passkeys,
            #[cfg(feature = "screens")]
            Self::AddPasskey { .. } => Call::AddPasskey,
            #[cfg(feature = "screens")]
            Self::EnablePasskeyUnlock { id, .. } => Call::EnablePasskeyUnlock { id: id.clone() },
            #[cfg(feature = "screens")]
            Self::RemovePasskey { id, .. } => Call::RemovePasskey { id: id.clone() },
            #[cfg(feature = "screens")]
            Self::ReauthPasskey { .. } => Call::ReauthPasskey,
            #[cfg(feature = "screens")]
            Self::ResetPasskey { .. } => Call::ResetPasskey,
            #[cfg(feature = "screens")]
            Self::ForgetResetPasskey { .. } => Call::ForgetResetPasskey,
            #[cfg(feature = "screens")]
            Self::UnlockWithRecoveryKey { .. } => Call::UnlockWithRecoveryKey,
            #[cfg(feature = "screens")]
            Self::DropSignIn { .. } => Call::DropSignIn,
            #[cfg(feature = "screens")]
            Self::ApproveLink { .. } => Call::ApproveLink,
            #[cfg(feature = "screens")]
            Self::AskLink { .. } => Call::AskLink,
            #[cfg(feature = "screens")]
            Self::CheckLink { .. } => Call::CheckLink,
            #[cfg(feature = "screens")]
            Self::DropLink { .. } => Call::DropLink,
            #[cfg(feature = "screens")]
            Self::StartHandoff { .. } => Call::StartHandoff,
            #[cfg(feature = "screens")]
            Self::FinishHandoff { .. } => Call::FinishHandoff,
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
    /// [`Event::StartLocal`].
    StartLocal,
    /// [`Event::DeleteLocal`]
    DeleteLocal,
    /// [`Event::EndSession`]
    EndSession,
    /// [`Event::PackLocal`]
    #[cfg(feature = "screens")]
    PackLocal,
    /// [`Event::LeaveLocal`]
    #[cfg(feature = "screens")]
    LeaveLocal,
    /// [`Event::RestoreLocal`]
    #[cfg(feature = "screens")]
    RestoreLocal,
    /// [`Event::AddLocal`]
    #[cfg(feature = "screens")]
    AddLocal,
    /// [`Event::CheckLocal`]
    #[cfg(feature = "screens")]
    CheckLocal,
    /// [`Event::SignOut`]
    SignOut,
    /// [`Event::ChangePassword`]
    ChangePassword,
    /// [`Event::ChangeEmail`]
    #[cfg(feature = "screens")]
    ChangeEmail,
    /// [`Event::TwoStepInfo`]
    #[cfg(feature = "screens")]
    TwoStepInfo,
    /// [`Event::StartTwoStep`]
    #[cfg(feature = "screens")]
    StartTwoStep,
    /// [`Event::ConfirmTwoStep`]
    #[cfg(feature = "screens")]
    ConfirmTwoStep,
    /// [`Event::NewBackupCodes`]
    #[cfg(feature = "screens")]
    NewBackupCodes,
    /// [`Event::TurnOffTwoStep`]
    #[cfg(feature = "screens")]
    TurnOffTwoStep,
    /// [`Event::ReauthPassword`]
    #[cfg(feature = "screens")]
    ReauthPassword,
    /// [`Event::NewRecoveryKey`]
    #[cfg(feature = "screens")]
    NewRecoveryKey,
    /// [`Event::SaveRecoveryKey`]
    #[cfg(feature = "screens")]
    SaveRecoveryKey,
    /// [`Event::CheckRecoveryKey`]
    #[cfg(feature = "screens")]
    CheckRecoveryKey,
    /// [`Event::RecoveryCheckDue`]
    #[cfg(feature = "screens")]
    RecoveryCheckDue,
    /// [`Event::RecoveryCheckLater`]
    #[cfg(feature = "screens")]
    RecoveryCheckLater,
    /// [`Event::LocalRecoveryKey`]
    #[cfg(feature = "screens")]
    LocalRecoveryKey,
    /// [`Event::BackupState`]
    #[cfg(feature = "screens")]
    BackupState,
    /// [`Event::WriteBackup`]
    #[cfg(feature = "screens")]
    WriteBackup,
    /// [`Event::OpenBackup`]
    #[cfg(feature = "screens")]
    OpenBackup,
    /// [`Event::RestoreBackup`]
    #[cfg(feature = "screens")]
    RestoreBackup,
    /// [`Event::Methods`]
    Methods,
    /// [`Event::SignUpCode`]
    SignUpCode,
    /// [`Event::Invitation`]
    Invitation,
    /// [`Event::EmailStatus`]
    EmailStatus,
    /// [`Event::ReminderEmails`]
    #[cfg(feature = "screens")]
    ReminderEmails,
    /// [`Event::SetReminderEmails`]
    #[cfg(feature = "screens")]
    SetReminderEmails,
    /// [`Event::Telemetry`]
    #[cfg(feature = "screens")]
    Telemetry,
    /// [`Event::SetTelemetry`]
    #[cfg(feature = "screens")]
    SetTelemetry,
    /// [`Event::EmailCode`]
    EmailCode,
    /// [`Event::ConfirmEmail`]
    ConfirmEmail,
    /// [`Event::Sessions`]
    #[cfg(feature = "screens")]
    Sessions,
    /// [`Event::RevokeSession`]
    #[cfg(feature = "screens")]
    RevokeSession {
        /// The session.
        id: String,
    },
    /// [`Event::RevokeOtherSessions`]
    #[cfg(feature = "screens")]
    RevokeOtherSessions,
    /// [`Event::Instance`]
    #[cfg(feature = "screens")]
    Instance,
    /// [`Event::DeleteAccount`]
    DeleteAccount,
    /// [`Event::SafetyCode`]
    SafetyCode,
    /// [`Event::ForgotPassword`]
    ForgotPassword,
    /// [`Event::CheckReset`]
    CheckReset,
    /// [`Event::ResetPassword`]
    ResetPassword,
    /// [`Event::PasskeySignIn`]
    #[cfg(feature = "screens")]
    PasskeySignIn,
    /// [`Event::Passkeys`]
    #[cfg(feature = "screens")]
    Passkeys,
    /// [`Event::AddPasskey`]
    #[cfg(feature = "screens")]
    AddPasskey,
    /// [`Event::EnablePasskeyUnlock`]
    #[cfg(feature = "screens")]
    EnablePasskeyUnlock {
        /// The passkey.
        id: String,
    },
    /// [`Event::RemovePasskey`]
    #[cfg(feature = "screens")]
    RemovePasskey {
        /// The passkey.
        id: String,
    },
    /// [`Event::ReauthPasskey`]
    #[cfg(feature = "screens")]
    ReauthPasskey,
    /// [`Event::ResetPasskey`]
    #[cfg(feature = "screens")]
    ResetPasskey,
    /// [`Event::ForgetResetPasskey`]
    #[cfg(feature = "screens")]
    ForgetResetPasskey,
    /// [`Event::UnlockWithRecoveryKey`]
    #[cfg(feature = "screens")]
    UnlockWithRecoveryKey,
    /// [`Event::DropSignIn`]
    #[cfg(feature = "screens")]
    DropSignIn,
    /// [`Event::ApproveLink`]
    #[cfg(feature = "screens")]
    ApproveLink,
    /// [`Event::AskLink`]
    #[cfg(feature = "screens")]
    AskLink,
    /// [`Event::CheckLink`]
    #[cfg(feature = "screens")]
    CheckLink,
    /// [`Event::DropLink`]
    #[cfg(feature = "screens")]
    DropLink,
    /// [`Event::StartHandoff`]
    #[cfg(feature = "screens")]
    StartHandoff,
    /// [`Event::FinishHandoff`]
    #[cfg(feature = "screens")]
    FinishHandoff,
}

/// Where a password reset goes next (the web's ResetPassword steps), for the shell to draw:
/// [`Outcome::ResetCheck`]'s, and a reset's [`Failure::step`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ResetStep {
    /// The recovery key, which opens the data (or starting over without it).
    Key,
    /// The new password.
    Password,
    /// The new password and the authenticator's code (two-step sign-in is on).
    Code,
    /// The link no longer works: the forgot form, to send a new one.
    Forgot,
}

impl ResetStep {
    /// The step a reset's failure goes back to; none to stay where it is.
    fn after(code: &str) -> Option<Self> {
        match code {
            "invalid_token" | "keys_changed" => Some(Self::Forgot),
            "keys_required" | "wrong_recovery_key" | "malformed_recovery_key" => Some(Self::Key),
            "code_required" => Some(Self::Code),
            _ => None,
        }
    }
}

/// A reset's failure with the step it goes back to.
fn reset_failure(failure: Failure) -> Failure {
    Failure {
        step: ResetStep::after(&failure.code),
        ..failure
    }
}

/// The fewest characters a new password has (the server's `MIN_PASSWORD_LENGTH`, the web's
/// `minlength`, which counts UTF-16 units).
const MIN_PASSWORD_LENGTH: usize = 8;

/// A new password shorter than [`MIN_PASSWORD_LENGTH`]: `password_too_short`.
fn check_new_password(password: &Password) -> Result<(), Failure> {
    if password.0.encode_utf16().count() < MIN_PASSWORD_LENGTH {
        return Err(Failure::code("password_too_short"));
    }
    Ok(())
}

/// `Revoked` (api.ts): what a password reset ended besides the sessions, for the app to say so.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Revoked {
    /// API keys.
    #[serde(default)]
    pub api_keys: u64,
    /// Agents' sessions.
    #[serde(default)]
    pub agents: u64,
    /// Passkeys (all but the one that opened the data).
    #[serde(default)]
    pub passkeys: u64,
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
        /// [`Event::ResetPassword`]: what the reset ended besides the sessions, when anything.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        revoked: Option<Revoked>,
        /// [`Event::TwoStep`] with a backup code: how many are left, for the shell to say.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        backup_left: Option<u64>,
    },
    /// The sign-in needs its second step: [`Event::TwoStep`] with this challenge.
    TwoStep {
        /// The challenge.
        challenge: String,
    },
    /// The password signed in but doesn't open the data: [`Event::UnlockWithRecoveryKey`] (or
    /// [`Event::DropSignIn`]). The session waits in the core until then.
    #[cfg(feature = "screens")]
    NeedsRecoveryKey {
        /// Why the password doesn't open it.
        reason: RecoverReason,
    },
    /// [`Event::ApproveLink`]: whether the master key went to the new device (no: the link is
    /// gone, or the server's key isn't the one in the link).
    #[cfg(feature = "screens")]
    LinkApproved {
        /// Whether it did.
        approved: bool,
    },
    /// [`Event::AskLink`]: the link for the unlocked device (a QR code of it, or the link itself).
    #[cfg(feature = "screens")]
    LinkAsked {
        /// The link; its fragment holds the secret.
        url: Sensitive,
    },
    /// [`Event::CheckLink`]: no answer yet; `expired`: the link is gone, none will come.
    #[cfg(feature = "screens")]
    LinkWaiting {
        /// Whether it's gone.
        expired: bool,
    },
    /// [`Event::Unlock`]: whether the master key opened (no: ask for the password).
    Unlocked {
        /// Whether it did.
        unlocked: bool,
    },
    /// Signed out, the store cleared: drop this core.
    SignedOut,
    /// [`Event::PackLocal`]: the bundle for the shell to keep (sealed: it holds the profile's
    /// key), and what the profile holds, for the question after logging in.
    #[cfg(feature = "screens")]
    LocalPacked {
        /// It.
        bundle: Sensitive,
        /// What's in it.
        counts: local_move::LocalCounts,
        /// The profile's user id (its personal space), as the bundle names it.
        user_id: String,
    },
    /// [`Event::RestoreLocal`]: the profile's key is kept here again; the engine can open as it.
    #[cfg(feature = "screens")]
    LocalRestored {
        /// The profile's user id.
        user_id: String,
    },
    /// [`Event::AddLocal`]: the records are in. `synced`: the server has all of them (into an
    /// account; for the profile's own, always) and none was left out: until then the shell keeps
    /// the bundle.
    #[cfg(feature = "screens")]
    LocalAdded {
        /// Whether it does.
        synced: bool,
        /// Records of the bundle left out, or not in the account after all: the bundle stays.
        skipped: u64,
        /// Into an account: the ids the profile's lists got there, for the shell to keep with
        /// the bundle and give the next Add ([`Event::AddLocal`]'s `moved`).
        moved: Option<String>,
    },
    /// The password changed.
    PasswordChanged,
    /// [`Event::ChangeEmail`]: the account signs in with this address now.
    #[cfg(feature = "screens")]
    EmailChanged {
        /// It, as the server keeps it.
        email: String,
    },
    /// [`Event::TwoStepInfo`]: whether two-step sign-in is on.
    #[cfg(feature = "screens")]
    TwoStepInfo {
        /// It.
        info: two_step::TwoStepInfo,
    },
    /// [`Event::StartTwoStep`]: the secret for the authenticator app.
    #[cfg(feature = "screens")]
    TwoStepSetup {
        /// It.
        setup: two_step::TwoStepSetup,
    },
    /// [`Event::ConfirmTwoStep`] (it's on now) and [`Event::NewBackupCodes`]: the backup codes,
    /// shown once.
    #[cfg(feature = "screens")]
    BackupCodes {
        /// Them.
        codes: Vec<Sensitive>,
    },
    /// [`Event::TurnOffTwoStep`]: it's off.
    #[cfg(feature = "screens")]
    TwoStepOff,
    /// The user proved it's them ([`Event::ReauthPassword`], [`Event::ReauthPasskey`]): the
    /// change that asked for it can go again.
    #[cfg(feature = "screens")]
    Reauthed,
    /// [`Event::NewRecoveryKey`]: the new key, to show until it's typed in again (never stored).
    #[cfg(feature = "screens")]
    RecoveryKey {
        /// It.
        recovery_key: Sensitive,
    },
    /// [`Event::SaveRecoveryKey`]: the new key replaced the old one.
    #[cfg(feature = "screens")]
    RecoveryKeySaved,
    /// [`Event::CheckRecoveryKey`]: whether the key typed is the account's.
    #[cfg(feature = "screens")]
    RecoveryKeyChecked {
        /// Whether it is.
        right: bool,
    },
    /// [`Event::RecoveryCheckDue`], [`Event::RecoveryCheckLater`]: whether to ask now.
    #[cfg(feature = "screens")]
    RecoveryCheck {
        /// Whether to.
        due: bool,
    },
    /// [`Event::BackupState`]: whether the local profile's recovery key is known.
    #[cfg(feature = "screens")]
    BackupState {
        /// Whether it is.
        recovery_known: bool,
    },
    /// [`Event::WriteBackup`]: the entries are written.
    #[cfg(feature = "screens")]
    BackupWritten {
        /// The records in it.
        records: usize,
        /// Records left out (no key on this device yet).
        skipped: usize,
    },
    /// [`Event::OpenBackup`]: the profile is set up with the backup's keys; open the engine and
    /// restore it.
    #[cfg(feature = "screens")]
    BackupOpened,
    /// [`Event::RestoreBackup`]: what it did.
    #[cfg(feature = "screens")]
    Restored {
        /// Records that changed or came new (and stayed: not those the server had deleted for
        /// good).
        restored: usize,
        /// Records the server had deleted for good: kept in Drafts (`purged` at the sync).
        in_drafts: usize,
        /// Records already here as in the backup.
        unchanged: usize,
        /// Records left out.
        skipped: usize,
        /// The backup's list ids to the ones they got here: its attachments go to those
        /// ([`crate::features::files::Event::RestoreBackupFile`]).
        #[serde(default)]
        spaces: std::collections::BTreeMap<String, String>,
        /// The backup's records that got new ids here.
        #[serde(default)]
        items: std::collections::BTreeMap<String, String>,
    },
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
        /// The address, as the server has it: another one than the shell's after a change whose
        /// answer got lost ([`Event::ChangeEmail`]).
        email: Option<String>,
    },
    /// [`Event::ReminderEmails`]: whether reminders can be emailed, and whether they are.
    #[cfg(feature = "screens")]
    ReminderEmails {
        /// This server mails and the account has an address.
        available: bool,
        /// They're on.
        on: bool,
        /// The address is confirmed (none go to one that isn't).
        verified: bool,
        /// The address.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        email: Option<String>,
    },
    /// [`Event::SetReminderEmails`]: they're on or off as asked.
    #[cfg(feature = "screens")]
    ReminderEmailsSet {
        /// Which.
        on: bool,
    },
    /// [`Event::Telemetry`], [`Event::SetTelemetry`]: diagnostics about this user.
    #[cfg(feature = "screens")]
    Telemetry {
        /// The server collects them.
        available: bool,
        /// About this user.
        on: bool,
        /// The server takes anonymous usage statistics (`me.usageStats`: Settings › Privacy's
        /// switch shows); read with [`Event::Telemetry`], none after a change.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage_stats: Option<bool>,
    },
    /// [`Event::ConfirmEmail`]: the address is confirmed.
    EmailConfirmed,
    /// The sessions.
    #[cfg(feature = "screens")]
    Sessions {
        /// Them.
        sessions: Vec<SessionInfo>,
        /// Them as Settings › Devices lists them, at the event's time (the native screens'; the
        /// web words its own).
        #[cfg(feature = "screens")]
        devices: devices::Devices,
    },
    /// Sessions ended.
    Revoked {
        /// How many.
        ended: u64,
    },
    /// [`Event::Instance`]: what the server says about itself.
    #[cfg(feature = "screens")]
    Instance {
        /// It.
        info: instance::InstanceInfo,
    },
    /// The account is gone and the store cleared: drop this core.
    Deleted,
    /// [`Event::SafetyCode`]: the user's safety code, as the web shows it (32 hex digits in
    /// groups of four).
    SafetyCode {
        /// It.
        code: String,
    },
    /// [`Event::ForgotPassword`]: the server took it (a link went out if the address has an
    /// account).
    ResetMailed,
    /// [`Event::CheckReset`]: the link works; what the reset will ask (`ResetCheck`).
    ResetCheck {
        /// The account has data: the reset needs its recovery key, or starts over.
        has_data: bool,
        /// How many of its passkeys can unlock ([`Event::ResetPasskey`] opens the data with one).
        passkeys: u64,
        /// Two-step sign-in is on: the reset needs its code.
        two_step: bool,
        /// What comes next: the recovery key (the account has data and none was given), else
        /// the new password, with the code when two-step sign-in is on.
        step: ResetStep,
    },
    /// [`Event::PasskeySignIn`]: signed in and unlocked, as [`Outcome::SignedIn`]; the passkey
    /// named no address, so the server's is here, for the shell's session.
    #[cfg(feature = "screens")]
    PasskeySignedIn {
        /// The user.
        user_id: String,
        /// The session's token.
        token: Sensitive,
        /// The account's address.
        email: String,
    },
    /// [`Event::StartHandoff`]: the browser's page that asks to sign this app in.
    #[cfg(feature = "screens")]
    HandoffAsked {
        /// `<server>/app-signin#c=…&s=…&k=…`.
        url: Sensitive,
    },
    /// [`Event::FinishHandoff`]: signed in and unlocked with the browser's session, as
    /// [`Outcome::PasskeySignedIn`].
    #[cfg(feature = "screens")]
    HandedOver {
        /// The user.
        user_id: String,
        /// The session's token.
        token: Sensitive,
        /// The account's address.
        email: String,
    },
    /// [`Event::Passkeys`]: the account's passkeys.
    #[cfg(feature = "screens")]
    Passkeys {
        /// Them, as the server lists them.
        passkeys: Vec<passkeys::PasskeyInfo>,
        /// Them as Settings › Passkeys lists them, at the event's time (the native screens').
        rows: Vec<passkeys::PasskeyRow>,
    },
    /// [`Event::AddPasskey`]: the passkey was added.
    #[cfg(feature = "screens")]
    PasskeyAdded {
        /// It.
        passkey: passkeys::PasskeyInfo,
        /// It unlocks too (else it signs in only: the password still unlocks).
        unlocks: bool,
    },
    /// [`Event::EnablePasskeyUnlock`]: whether the passkey unlocks now (no: its authenticator
    /// has no PRF; it still signs in).
    #[cfg(feature = "screens")]
    PasskeyUnlock {
        /// Whether it does.
        unlocks: bool,
    },
    /// [`Event::RemovePasskey`]: the passkey is gone.
    #[cfg(feature = "screens")]
    PasskeyRemoved,
    /// [`Event::ResetPasskey`]: the passkey opened this account's data; the reset's new password
    /// comes next ([`Event::ResetPassword`] with `passkey`).
    #[cfg(feature = "screens")]
    ResetPasskeyOpened,
    /// [`Event::ForgetResetPasskey`]: the master key it held is gone.
    #[cfg(feature = "screens")]
    ResetPasskeyForgotten,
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
    again: Option<Again>,
}

/// The address and password a sign-in was typed with, while it may still need them: the login
/// slot is tried once more with its own parameters when this login's don't open it
/// ([`slot_keys`], the web's `openLoginSlot`).
#[derive(Clone)]
#[cfg_attr(
    not(feature = "screens"),
    expect(dead_code, reason = "only the native retry (`slot_keys`) reads it")
)]
struct Again {
    email: String,
    password: Password,
}

/// A passkey opened the data during a password reset ([`Event::ResetPasskey`]): kept until
/// [`Event::ResetPassword`] with the same link takes it. Never in `Debug`. Without `screens`
/// nothing makes one, and a reset that names a passkey is refused.
struct ResetKey {
    token: Zeroizing<String>,
    passkey: String,
    master_key: Zeroizing<Vec<u8>>,
}

/// The account feature's own state: a sign-in waiting for its second step. Not in the model,
/// since it holds keys.
#[derive(Default)]
pub struct State {
    pending: Rc<RefCell<Option<PendingLogin>>>,
    /// A password reset's master key, opened with a passkey.
    reset_key: Rc<RefCell<Option<ResetKey>>>,
    #[cfg(feature = "screens")]
    recover: Rc<RefCell<Option<recover::Waiting>>>,
    /// A new recovery key's slot until it's saved ([`Event::NewRecoveryKey`]).
    #[cfg(feature = "screens")]
    recovery: Rc<RefCell<Option<recovery::NewRecovery>>>,
    /// A sign-in through the browser, until its redirect ([`Event::StartHandoff`]).
    #[cfg(feature = "screens")]
    handoff: Rc<RefCell<Option<handoff::Asked>>>,
}

impl std::fmt::Debug for State {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut d = f.debug_struct("State");
        d.field("pending", &self.pending.borrow().is_some())
            .field("reset_key", &self.reset_key.borrow().is_some());
        #[cfg(feature = "screens")]
        d.field("recover", &self.recover.borrow().is_some());
        #[cfg(feature = "screens")]
        d.field("recovery", &self.recovery.borrow().is_some());
        #[cfg(feature = "screens")]
        d.field("handoff", &self.handoff.borrow().is_some());
        d.finish()
    }
}

/// The core's random stream as the kernel's [`Random`].
struct Rng(Rc<RefCell<Stream>>);

impl Random for Rng {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.borrow_mut().fill(dest);
    }
}

/// A time in ms as JS keeps it.
#[cfg(feature = "screens")]
#[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
fn ms(now: i64) -> f64 {
    now as f64
}

/// What a flow works with.
struct Ctx {
    api: Api,
    meta: DeviceMeta,
    rng: Rng,
    master_key: Rc<RefCell<Option<Key>>>,
    pending: Rc<RefCell<Option<PendingLogin>>>,
    reset_key: Rc<RefCell<Option<ResetKey>>>,
    /// A sign-in waiting for its recovery key.
    #[cfg(feature = "screens")]
    recover: Rc<RefCell<Option<recover::Waiting>>>,
    #[cfg(feature = "screens")]
    recovery: Rc<RefCell<Option<recovery::NewRecovery>>>,
    #[cfg(feature = "screens")]
    handoff: Rc<RefCell<Option<handoff::Asked>>>,
    /// The event's time (ms).
    #[cfg(feature = "screens")]
    now: f64,
    /// The engine's gate and slot ([`Host::engine_handle`]): signing out stops it.
    engine: (Gate, Rc<RefCell<Option<Rc<Engine>>>>),
}

/// Handles an event: starts its flow on the host's executor and runs it as far as it goes.
pub fn update(state: &State, host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    let bridge = host.bridge();
    // A local profile (Get started, or started from a backup): no server, so its attachments are
    // kept on this device ([`crate::features::files::Event::Local`]), set here so no shell
    // forgets it.
    #[cfg(feature = "screens")]
    if matches!(event, Event::StartLocal { .. } | Event::OpenBackup { .. }) {
        bridge.local.set(true);
    }
    let Some(random) = host.random() else {
        let result = Outcome::Failed(Failure::code("no_secrets"));
        fx.tell(Effect::Account(AccountOp::Done { call, result }));
        return;
    };
    let ctx = Ctx {
        api: Api::new(Rc::clone(&bridge)),
        meta: DeviceMeta(HostStorage::new(Rc::clone(&bridge))),
        rng: Rng(random),
        master_key: host.master_key(),
        pending: Rc::clone(&state.pending),
        reset_key: Rc::clone(&state.reset_key),
        #[cfg(feature = "screens")]
        recover: Rc::clone(&state.recover),
        #[cfg(feature = "screens")]
        recovery: Rc::clone(&state.recovery),
        #[cfg(feature = "screens")]
        handoff: Rc::clone(&state.handoff),
        #[cfg(feature = "screens")]
        now: ms(event.now()),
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
        #[cfg(feature = "screens")]
        Event::UnlockWithRecoveryKey { recovery_key, .. } => {
            recover::unlock_with_recovery_key(ctx, &recovery_key).await
        }
        #[cfg(feature = "screens")]
        Event::DropSignIn { .. } => recover::drop_sign_in(ctx).await,
        #[cfg(feature = "screens")]
        Event::ApproveLink {
            server,
            home,
            id,
            key_hash,
            secret,
            ..
        } => {
            if !device_link::same_server(&server, &home) {
                return Err(Failure::code("other_server"));
            }
            device_link::approve(ctx, &id, &key_hash, secret.as_ref()).await
        }
        #[cfg(feature = "screens")]
        Event::AskLink { server, .. } => device_link::ask(ctx, &server).await,
        #[cfg(feature = "screens")]
        Event::CheckLink { .. } => device_link::check(ctx).await,
        #[cfg(feature = "screens")]
        Event::DropLink { .. } => device_link::drop_link(ctx).await,
        #[cfg(feature = "screens")]
        Event::StartHandoff {
            server, package, ..
        } => handoff::ask(ctx, &server, &package),
        #[cfg(feature = "screens")]
        Event::FinishHandoff { url, .. } => handoff::finish(ctx, url.expose()).await,
        #[cfg(feature = "screens")]
        Event::StartLocal { user_id, kept, .. } => start_local(ctx, &user_id, kept).await,
        #[cfg(not(feature = "screens"))]
        Event::StartLocal { user_id, .. } => start_local(ctx, &user_id).await,
        Event::DeleteLocal { .. } => delete_local(ctx).await,
        Event::EndSession { user_id, .. } => end_session(ctx, &user_id).await,
        #[cfg(feature = "screens")]
        Event::PackLocal { files, .. } => local_move::pack(ctx, files).await,
        #[cfg(feature = "screens")]
        Event::LeaveLocal { bundle, .. } => local_move::leave(ctx, &bundle).await,
        #[cfg(feature = "screens")]
        Event::RestoreLocal { bundle, moved, .. } => {
            local_move::restore(ctx, &bundle, moved.as_deref()).await
        }
        #[cfg(feature = "screens")]
        Event::AddLocal {
            bundle,
            join,
            moved,
            ..
        } => local_move::add(ctx, &bundle, join, moved.as_deref()).await,
        #[cfg(feature = "screens")]
        Event::CheckLocal { from, .. } => local_move::check(ctx, &from).await,
        Event::SignOut { force, .. } => sign_out(ctx, force).await,
        Event::ChangePassword {
            email,
            current,
            next,
            ..
        } => change_password(ctx, &email, &current, &next).await,
        #[cfg(feature = "screens")]
        Event::ChangeEmail {
            email,
            to,
            password,
            code,
            locale,
            ..
        } => {
            let to = to.trim().to_lowercase();
            if code.is_none() {
                // The password first: a wrong one mails nothing.
                two_step::reauth(&ctx.api, &email, &password).await?;
                let purpose = EmailCodePurpose::Change;
                if email_code(&ctx.api, purpose, Some(to.clone()), locale.clone()).await? {
                    return Ok(Outcome::CodeSent { sent: true });
                }
            }
            change_email(ctx, &email, to, &password, code, locale).await
        }
        #[cfg(feature = "screens")]
        Event::TwoStepInfo { .. } => Ok(Outcome::TwoStepInfo {
            info: two_step::info(&ctx.api).await?,
        }),
        #[cfg(feature = "screens")]
        Event::StartTwoStep { .. } => Ok(Outcome::TwoStepSetup {
            setup: two_step::start(&ctx.api).await?,
        }),
        #[cfg(feature = "screens")]
        Event::ConfirmTwoStep { code, .. } => Ok(Outcome::BackupCodes {
            codes: two_step::confirm(&ctx.api, &code).await?,
        }),
        #[cfg(feature = "screens")]
        Event::NewBackupCodes { .. } => Ok(Outcome::BackupCodes {
            codes: two_step::renew(&ctx.api).await?,
        }),
        #[cfg(feature = "screens")]
        Event::TurnOffTwoStep { .. } => {
            two_step::turn_off(&ctx.api).await?;
            Ok(Outcome::TwoStepOff)
        }
        #[cfg(feature = "screens")]
        Event::ReauthPassword {
            email, password, ..
        } => {
            two_step::reauth(&ctx.api, &email, &password).await?;
            Ok(Outcome::Reauthed)
        }
        #[cfg(feature = "screens")]
        Event::NewRecoveryKey { email, current, .. } => {
            recovery::new_recovery_key(ctx, &email, &current).await
        }
        #[cfg(feature = "screens")]
        Event::SaveRecoveryKey { typed, .. } => recovery::save_recovery_key(ctx, &typed).await,
        #[cfg(feature = "screens")]
        Event::CheckRecoveryKey { typed, .. } => recovery::check_recovery_key(ctx, &typed).await,
        #[cfg(feature = "screens")]
        Event::RecoveryCheckDue { .. } => recovery::recovery_check_due(ctx).await,
        #[cfg(feature = "screens")]
        Event::RecoveryCheckLater { .. } => recovery::recovery_check_later(ctx).await,
        #[cfg(feature = "screens")]
        Event::LocalRecoveryKey { .. } => backup::local_recovery_key(ctx).await,
        #[cfg(feature = "screens")]
        Event::BackupState { .. } => backup::backup_state(ctx).await,
        #[cfg(feature = "screens")]
        Event::WriteBackup {
            local,
            manifest,
            records,
            ..
        } => backup::write_backup(ctx, local, &manifest, &records).await,
        #[cfg(feature = "screens")]
        Event::OpenBackup {
            user_id,
            manifest,
            records,
            recovery_key,
            ..
        } => backup::open_backup(ctx, &user_id, &manifest, &records, &recovery_key).await,
        #[cfg(feature = "screens")]
        Event::RestoreBackup {
            manifest,
            records,
            recovery_key,
            sync,
            ..
        } => backup::restore_backup(ctx, &manifest, &records, &recovery_key, sync).await,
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
            let body = serde_json::json!({ "token": token.expose() });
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
            let email = me.get("email").and_then(Value::as_str).map(str::to_owned);
            Ok(Outcome::EmailStatus { verified, email })
        }
        #[cfg(feature = "screens")]
        Event::ReminderEmails { .. } => {
            let me = ctx.api.ok(Method::Get, "/me", None).await?;
            let emails = me.get("reminderEmails");
            let flag = |key: &str| {
                emails
                    .and_then(|e| e.get(key))
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
            };
            Ok(Outcome::ReminderEmails {
                available: flag("available"),
                on: flag("on"),
                verified: me
                    .get("emailVerified")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                email: me.get("email").and_then(Value::as_str).map(str::to_owned),
            })
        }
        #[cfg(feature = "screens")]
        Event::SetReminderEmails { on, locale, .. } => {
            // What the web sends: on and the language, nothing else.
            let locale = if locale == "de" { "de" } else { "en" };
            let body = serde_json::json!({ "on": on, "locale": locale });
            ctx.api
                .ok(Method::Put, "/me/reminder-emails", Some(&body))
                .await?;
            Ok(Outcome::ReminderEmailsSet { on })
        }
        #[cfg(feature = "screens")]
        Event::Telemetry { .. } => {
            let me = ctx.api.ok(Method::Get, "/me", None).await?;
            let t = me.get("telemetry");
            let flag = |k: &str| t.and_then(|t| t.get(k)).and_then(Value::as_bool);
            Ok(Outcome::Telemetry {
                available: flag("available").unwrap_or(false),
                on: flag("on").unwrap_or(false),
                usage_stats: Some(
                    me.get("usageStats")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                ),
            })
        }
        #[cfg(feature = "screens")]
        Event::SetTelemetry { on, .. } => {
            let body = serde_json::json!({ "on": on });
            match ctx
                .api
                .fetch(Method::Put, "/me/telemetry", Some(&body))
                .await?
            {
                (200..300, _) => Ok(Outcome::Telemetry {
                    available: true,
                    on,
                    usage_stats: None,
                }),
                (status, json) => Err(Failure::of(status, &json)),
            }
        }
        Event::EmailCode {
            purpose,
            email,
            locale,
            ..
        } => {
            let sent = email_code(&ctx.api, purpose, email, locale).await?;
            Ok(Outcome::CodeSent { sent })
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
        #[cfg(feature = "screens")]
        Event::Sessions { now } => {
            let json = ctx.api.ok(Method::Get, "/sessions", None).await?;
            let sessions: Vec<SessionInfo> =
                serde_json::from_value(json).map_err(|_| Failure::code("bad_answer"))?;
            #[cfg(feature = "screens")]
            let devices = devices::devices(&sessions, now);
            #[cfg(not(feature = "screens"))]
            let _ = now;
            Ok(Outcome::Sessions {
                #[cfg(feature = "screens")]
                devices,
                sessions,
            })
        }
        #[cfg(feature = "screens")]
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
        #[cfg(feature = "screens")]
        Event::RevokeOtherSessions { .. } => {
            let json = ctx.api.ok(Method::Delete, "/sessions", None).await?;
            let ended = json.get("ended").and_then(Value::as_u64).unwrap_or(0);
            Ok(Outcome::Revoked { ended })
        }
        #[cfg(feature = "screens")]
        Event::Instance { .. } => {
            let json = ctx.api.ok(Method::Get, "/instance", None).await?;
            Ok(Outcome::Instance {
                info: instance::instance_info(&json),
            })
        }
        Event::DeleteAccount {
            email,
            password,
            lists,
            ..
        } => delete_account(ctx, &email, &password, &lists).await,
        Event::SafetyCode { .. } => {
            let key = ctx.master_key.borrow().clone();
            let key = key.ok_or_else(|| Failure::code("locked"))?;
            Ok(Outcome::SafetyCode {
                code: safety_code(key.as_slice())?,
            })
        }
        Event::ForgotPassword { email, locale, .. } => {
            let mut body = Map::new();
            body.insert("email".to_owned(), Value::String(email));
            insert(&mut body, "locale", locale);
            ctx.api
                .ok(
                    Method::Post,
                    "/auth/password/forgot",
                    Some(&Value::Object(body)),
                )
                .await?;
            Ok(Outcome::ResetMailed)
        }
        Event::CheckReset {
            token,
            email,
            recovery_key,
            ..
        } => {
            // A check (the link opened again, or the recovery key) is no longer the passkey's reset.
            *ctx.reset_key.borrow_mut() = None;
            let check = check_reset(&ctx.api, &token.0, &email)
                .await
                .map_err(reset_failure)?;
            if let (Some(keys), Some(recovery_key)) = (&check.keys, &recovery_key) {
                open_with_recovery_key(&keys.recovery, recovery_key).map_err(reset_failure)?;
            }
            let step = if check.keys.is_some() && recovery_key.is_none() {
                ResetStep::Key
            } else if check.two_step {
                ResetStep::Code
            } else {
                ResetStep::Password
            };
            Ok(Outcome::ResetCheck {
                has_data: check.keys.is_some(),
                passkeys: check.passkeys,
                two_step: check.two_step,
                step,
            })
        }
        Event::ResetPassword {
            token,
            email,
            password,
            recovery_key,
            start_over,
            code,
            passkey,
            ..
        } => {
            let reset = Reset {
                token: &token.0,
                email: &email,
                password: &password,
                recovery_key: recovery_key.as_ref(),
                start_over,
                code: code.as_ref(),
                passkey,
            };
            reset_password(ctx, &reset).await.map_err(reset_failure)
        }
        #[cfg(feature = "screens")]
        Event::PasskeySignIn {
            immediate,
            server_host,
            ..
        } => passkeys::sign_in(ctx, &server_host, immediate).await,
        #[cfg(feature = "screens")]
        Event::Passkeys { now } => passkeys::passkeys(ctx, now).await,
        #[cfg(feature = "screens")]
        Event::AddPasskey { server_host, .. } => passkeys::add(ctx, &server_host).await,
        #[cfg(feature = "screens")]
        Event::EnablePasskeyUnlock {
            id, server_host, ..
        } => passkeys::enable_unlock(ctx, &server_host, &id).await,
        #[cfg(feature = "screens")]
        Event::RemovePasskey { id, .. } => passkeys::remove(ctx, &id).await,
        #[cfg(feature = "screens")]
        Event::ReauthPasskey { server_host, .. } => passkeys::reauth(ctx, &server_host).await,
        #[cfg(feature = "screens")]
        Event::ResetPasskey {
            token,
            email,
            server_host,
            ..
        } => passkeys::reset(ctx, &server_host, &token, &email).await,
        #[cfg(feature = "screens")]
        Event::ForgetResetPasskey { .. } => {
            *ctx.reset_key.borrow_mut() = None;
            Ok(Outcome::ResetPasskeyForgotten)
        }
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
pub(crate) async fn login_params(api: &Api, email: &str) -> Result<LoginParams, Failure> {
    Ok(server_params(api, email).await?.unwrap_or(PARAMS_BEFORE))
}

/// The same, `None` from a server without the route: a new password's keys need to know
/// ([`new_password_keys`]), since an account of today may have the same parameters.
async fn server_params(api: &Api, email: &str) -> Result<Option<LoginParams>, Failure> {
    let body = json!({ "email": email });
    let (status, json) = api
        .fetch(Method::Post, "/auth/password/params", Some(&body))
        .await?;
    match status {
        404 => Ok(None),
        200..300 => checked_login_params(&json)
            .map(Some)
            .ok_or_else(|| Failure::code("weak_params")),
        _ => Err(Failure::of(status, &json)),
    }
}

/// `newPasswordKeys`: a new password's keys on [`DEFAULT_KDF`] (an older server:
/// `LOGIN_KDF` with Ensydo's labels, all it knows; then no `kdf` is sent).
async fn new_password_keys(
    api: &Api,
    email: &str,
    password: &Password,
    params: Option<&LoginParams>,
) -> Result<(AllLoginKeys, bool), Failure> {
    let Some(params) = params else {
        let ensydo = LoginParams {
            labels: LoginLabels::Ensydo,
            ..PARAMS_BEFORE
        };
        let keys = api.login_keys(email, password, &ensydo, false).await?;
        return Ok((keys, false));
    };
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
    check_new_password(password)?;
    let params = server_params(&ctx.api, email).await?;
    let (keys, send_kdf) = new_password_keys(&ctx.api, email, password, params.as_ref()).await?;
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
    signed_in(ctx, keys, None, None, &answer).await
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
            let again = Again {
                email: email.to_owned(),
                password: password.clone(),
            };
            return signed_in(ctx, keys, device, Some(again), &json).await;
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
        again,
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
                again,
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
                again,
            });
        }
        return Err(failure);
    }
    let mut outcome = signed_in(ctx, keys, device, again, &json).await?;
    if let Outcome::SignedIn { backup_left, .. } = &mut outcome {
        *backup_left = json.get("backupLeft").and_then(Value::as_u64);
    }
    Ok(outcome)
}

/// After the server took the login: the second step, or the session, the user, the master key
/// (set up on first use) and the device binding.
async fn signed_in(
    ctx: &mut Ctx,
    keys: AllLoginKeys,
    device: Option<String>,
    again: Option<Again>,
    answer: &Value,
) -> Result<Outcome, Failure> {
    let text = |key: &str| answer.get(key).and_then(Value::as_str).map(str::to_owned);
    if let Some(challenge) = text("twoStep") {
        *ctx.pending.borrow_mut() = Some(PendingLogin {
            challenge: challenge.clone(),
            keys,
            device,
            again,
        });
        return Ok(Outcome::TwoStep { challenge });
    }
    let Some(token) = text("token") else {
        return Err(Failure::code("bad_answer"));
    };
    let token = Sensitive(Zeroizing::new(token));
    let device = text("device").or(device);
    ctx.api.sign_in(&token.0);
    #[cfg(feature = "screens")]
    let keys_kept = keys.clone();
    let opened = open_session(ctx, keys).await;
    #[cfg(feature = "screens")]
    let opened = match opened {
        // Another device may have moved the login slot to stronger parameters since this login
        // asked for them: the password opens it with the slot's own (the web's `openLoginSlot`),
        // before the recovery key is asked, whose write-back would put the slot back under this
        // login's.
        Err(failure) if failure.code == "wrong_password" => match again.as_ref() {
            Some(again) => match slot_keys(ctx, again, &keys_kept).await {
                Some(slot_keys) => open_session(ctx, slot_keys).await.or(Err(failure)),
                None => Err(failure),
            },
            None => Err(failure),
        },
        other => other,
    };
    match opened {
        Ok((user_id, recovery_key)) => Ok(Outcome::SignedIn {
            user_id,
            token,
            device,
            recovery_key,
            revoked: None,
            backup_left: None,
        }),
        Err(failure) => {
            // The password signed in but doesn't open the data: the recovery key comes next.
            #[cfg(feature = "screens")]
            if let Some(reason) = recover::reason(&failure) {
                return Ok(recover::wait(ctx, reason, keys_kept, token, device));
            }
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

/// The password's keys under the stored login slot's own parameters, when they differ from this
/// login's (and are ones a login may have, `acceptable_login_kdf`); `None` otherwise, or when the
/// blob can't be fetched.
#[cfg(feature = "screens")]
async fn slot_keys(ctx: &Ctx, again: &Again, keys: &AllLoginKeys) -> Option<AllLoginKeys> {
    let stored = AccountApi::get_keys(&ctx.api).await.ok()??;
    let UnlockSlot::Login(slot) = stored.blob.passphrase else {
        return None;
    };
    let kdf = login_slot_kdf(&slot);
    if same_kdf(&kdf, &keys.kdf) || !acceptable_login_kdf(&kdf) {
        return None;
    }
    let params = login_slot_params(&slot);
    ctx.api
        .login_keys(&again.email, &again.password, &params, false)
        .await
        .ok()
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
    refuse_bound(ctx, &user_id).await?;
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

/// Before a sign-in as `user_id` binds this device: a store whose key is another user's (a
/// clear that failed left it) fails as `bound`, so nobody's records come under another account.
/// Bound to the same user (signed in again) is fine, and so is a binding without this device's
/// copy, which nothing can tell unless the store says whose it is ([`refuse_owned`]).
async fn refuse_bound(ctx: &mut Ctx, user_id: &str) -> Result<(), Failure> {
    refuse_owned(ctx, user_id).await?;
    let failed = |e| Failure::from_engine(&e);
    let copy = ctx.meta.get_meta(DEVICE_COPY).await.map_err(failed)?;
    if copy.is_none_or(|c| c.is_empty())
        || !is_bound(&ctx.meta).await.map_err(failed)?
        || unlock_on_device(&mut ctx.rng, &ctx.meta, user_id)
            .await
            .map_err(failed)?
            .is_some()
    {
        return Ok(());
    }
    Err(Failure::code("bound"))
}

/// A store that says it's another user's ([`STORE_OWNER`]) fails as `bound`, with or without
/// its keys: its records, unsynced ones among them, would come under `user_id`.
async fn refuse_owned(ctx: &Ctx, user_id: &str) -> Result<(), Failure> {
    let owner = ctx.meta.get_meta(STORE_OWNER).await;
    match owner.map_err(|e| Failure::from_engine(&e))? {
        Some(owner) if !owner.is_empty() && owner != user_id => Err(Failure::code("bound")),
        _ => Ok(()),
    }
}

/// Before starting over clears this device: a store no account is open in, with changes that never
/// reached a server, fails as `bound`. Whose it is can't be compared (the reset doesn't say which
/// account it's for), and the shell can set it aside, as before a sign-in.
async fn refuse_kept(ctx: &Ctx) -> Result<(), Failure> {
    if ctx.master_key.borrow().is_some() {
        return Ok(());
    }
    match unsynced_changes(&ctx.meta.0).await {
        Ok(0) => Ok(()),
        Ok(_) => Err(Failure::code("bound")),
        Err(e) => Err(Failure::from_engine(&e)),
    }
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

/// [`Event::StartLocal`]: a new master key kept on this device, or the one it already holds. A
/// sealed key that doesn't open is left as it is (`unlocked` false), never written over; with
/// `kept`, an unbound store is `not_bound` (no new key). Another user's store is `bound`.
async fn start_local(
    ctx: &mut Ctx,
    user_id: &str,
    #[cfg(feature = "screens")] kept: bool,
) -> Result<Outcome, Failure> {
    let failed = |e| Failure::from_engine(&e);
    if is_bound(&ctx.meta).await.map_err(failed)? {
        let key = unlock_on_device(&mut ctx.rng, &ctx.meta, user_id)
            .await
            .map_err(failed)?;
        if let Some(key) = &key {
            keep_master_key(ctx, key)?;
        }
        return Ok(Outcome::Unlocked {
            unlocked: key.is_some(),
        });
    }
    refuse_owned(ctx, user_id).await?;
    #[cfg(feature = "screens")]
    if kept {
        return Err(Failure::code("not_bound"));
    }
    let master_key = generate_key(&mut ctx.rng);
    bind_local(&mut ctx.rng, &ctx.meta, user_id, master_key.as_slice())
        .await
        .map_err(failed)?;
    keep_master_key(ctx, master_key.as_slice())?;
    Ok(Outcome::Unlocked { unlocked: true })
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
    if let Some(engine) = ctx.engine.1.borrow_mut().take() {
        engine.storage.close();
    }
}

/// [`Event::DeleteLocal`]: the engine stops and the profile's records and key go from the store.
/// Nothing asks a server: a local profile has none.
async fn delete_local(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    // An engine still opening is stopped once it's open, not left to open after the clear.
    open_engine(ctx).await;
    stop_engine(ctx);
    clear(ctx).await;
    Ok(Outcome::SignedOut)
}

/// [`Event::EndSession`]. The owner first: without its keys, only that keeps another account out
/// ([`refuse_owned`]); when it can't be written the keys stay, which do the same ([`refuse_bound`]).
/// Also for a store whose keys an unlock dropped already (they're there, empty). A store that says
/// it's someone else's keeps saying so, and one that never had keys has nothing of an account to
/// mark (a fresh one, after a lost storage key).
async fn end_session(ctx: &Ctx, user_id: &str) -> Result<Outcome, Failure> {
    let failed = |e| Failure::from_engine(&e);
    if was_bound(&ctx.meta).await.map_err(failed)? {
        let owner = ctx.meta.get_meta(STORE_OWNER).await.map_err(failed)?;
        if owner.is_none_or(|o| o.is_empty()) {
            ctx.meta
                .set_meta(STORE_OWNER, user_id)
                .await
                .map_err(failed)?;
        }
        unbind_device(&ctx.meta).await.map_err(failed)?;
    }
    *ctx.master_key.borrow_mut() = None;
    *ctx.pending.borrow_mut() = None;
    Ok(Outcome::SignedOut)
}

/// The web's `end`: sync, refuse while changes haven't reached the server (unless `force`),
/// stop the engine, end the session, forget the account here. What the app writes by itself after
/// a sync (a new account's profile, the recovery check's start) may come in behind the last push:
/// a sync that worked is followed by up to two more while something waits, so such a write
/// doesn't refuse the sign-out.
async fn sign_out(ctx: &mut Ctx, force: bool) -> Result<Outcome, Failure> {
    let engine = open_engine(ctx).await;
    let mut again = 2;
    loop {
        let mut reached = false;
        if let Some(engine) = &engine {
            // The activity history that waits on the device goes along (the web's `end`).
            let mut synced = engine.flush_history().await.map(|_| ());
            if synced.is_ok() {
                synced = engine.sync().await;
            }
            match synced {
                Ok(()) => reached = true,
                Err(e) => {
                    let failure = Failure::from_engine(&e);
                    ctx.api
                        .warnings
                        .borrow_mut()
                        .push(format!("sync: {}", failure.code));
                }
            }
        }
        // From here on nothing is written any more: a change that comes in while it's counted, or
        // while the server is told, is refused instead of going with the store.
        if let Some(engine) = &engine {
            engine.storage.close();
        }
        if force {
            break;
        }
        // What the user would miss: not the history, which may not have gone out.
        let unsynced = unsynced_changes(&ctx.meta.0).await;
        if matches!(unsynced, Ok(0)) {
            break;
        }
        if let Some(engine) = &engine {
            engine.storage.reopen();
        }
        let unsynced = unsynced.map_err(|e| Failure::from_engine(&e))?;
        if !reached || again == 0 {
            return Err(Failure {
                message: Some(format!("{unsynced} records haven't reached the server")),
                count: Some(unsynced as u64),
                ..Failure::code("unsynced")
            });
        }
        again -= 1;
    }
    drop(engine);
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
    let known = server_params(&ctx.api, email).await?;
    let params = known.unwrap_or(PARAMS_BEFORE);
    let old = ctx.api.login_keys(email, current, &params, false).await?;
    let (fresh, send_kdf) = new_password_keys(&ctx.api, email, next, known.as_ref()).await?;
    for _ in 0..2 {
        let keys = rewrapped(ctx, &fresh).await?;
        let mut body = login_body(&old, &fresh, send_kdf, keys)?;
        body.insert("password".into(), fresh.now.auth_key.clone().into());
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

/// The key blob with its login slot wrapped for a `fresh` login, as the server takes it (`keys`);
/// `None` when no login opens it. `locked` without the master key: the slot couldn't follow, and
/// the new login would sign in but no longer open the data.
async fn rewrapped(ctx: &mut Ctx, fresh: &AllLoginKeys) -> Result<Option<Value>, Failure> {
    let stored = {
        use ensydo_kernel::account::AccountApi as _;
        ctx.api
            .get_keys()
            .await
            .map_err(|e| Failure::from_engine(&e))?
    };
    let Some(stored) = stored.filter(|s| uses_login_key(&s.blob)) else {
        return Ok(None);
    };
    let master_key = ctx.master_key.borrow().clone();
    let master_key = master_key.ok_or_else(|| Failure::code("locked"))?;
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
    Ok(Some(json!({ "blob": blob, "rev": stored.rev })))
}

/// What a change of the login sends beside its new password: the current login's proof, the new
/// one's parameters (`send_kdf`) and the [`rewrapped`] keys.
fn login_body(
    old: &AllLoginKeys,
    fresh: &AllLoginKeys,
    send_kdf: bool,
    keys: Option<Value>,
) -> Result<Map<String, Value>, Failure> {
    let mut body = Map::new();
    body.insert("current".into(), old.now.auth_key.clone().into());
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
    Ok(body)
}

/// `requestEmailCode`: whether the code was mailed; `false` on a server without mail.
async fn email_code(
    api: &Api,
    purpose: EmailCodePurpose,
    email: Option<String>,
    locale: Option<String>,
) -> Result<bool, Failure> {
    let purpose = match purpose {
        EmailCodePurpose::Confirm => "confirm",
        EmailCodePurpose::Change => "change",
    };
    let mut body = Map::new();
    insert(&mut body, "purpose", Some(purpose.to_owned()));
    insert(&mut body, "email", email);
    insert(&mut body, "locale", locale);
    let body = Value::Object(body);
    match api
        .fetch(Method::Post, "/auth/email/code", Some(&body))
        .await?
    {
        (204 | 200, _) => Ok(true),
        // No mail on this server.
        (404, _) => Ok(false),
        (status, json) => Err(Failure::of(status, &json)),
    }
}

/// `changeEmail` (account.svelte.ts): the login of the new address `to`, derived with the same
/// password, and the keys wrapped for it; the server swaps both at once.
#[cfg(feature = "screens")]
async fn change_email(
    ctx: &mut Ctx,
    email: &str,
    to: String,
    password: &Password,
    code: Option<Sensitive>,
    locale: Option<String>,
) -> Result<Outcome, Failure> {
    let known = server_params(&ctx.api, email).await?;
    let params = known.unwrap_or(PARAMS_BEFORE);
    let old = ctx.api.login_keys(email, password, &params, false).await?;
    let (fresh, send_kdf) = new_password_keys(&ctx.api, &to, password, known.as_ref()).await?;
    for _ in 0..2 {
        let keys = rewrapped(ctx, &fresh).await?;
        let mut body = login_body(&old, &fresh, send_kdf, keys)?;
        body.insert("password".into(), fresh.now.auth_key.clone().into());
        body.insert("email".into(), to.clone().into());
        insert(&mut body, "locale", locale.clone());
        insert(
            &mut body,
            "code",
            code.as_ref().map(|c| c.expose().to_owned()),
        );
        let (status, json) = ctx
            .api
            .fetch(
                Method::Post,
                "/auth/email/change",
                Some(&Value::Object(body)),
            )
            .await?;
        if (200..300).contains(&status) {
            return Ok(Outcome::EmailChanged { email: to });
        }
        let failure = Failure::of(status, &json);
        // Another device changed the keys meanwhile: once more.
        if failure.code != "keys_changed" {
            return Err(failure);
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

/// The user's own safety code (`ProfilePage.svelte`: `fingerprint(await
/// engine.shareIdentity())`): the fingerprint of both their sharing keys, derived from the
/// master key, as [`crate::screens::members`] shows other people's.
///
/// # Errors
/// `bad_key` for a master key that isn't 32 bytes.
pub fn safety_code(master_key: &[u8]) -> Result<String, Failure> {
    let bad = |_| Failure::code("bad_key");
    let identity = ensydo_kernel::keys::derive_identity(master_key).map_err(bad)?;
    let kem = ensydo_kernel::pq::derive_kem_identity(master_key).map_err(bad)?;
    ensydo_kernel::keys::fingerprint(&identity.public_key, Some(&kem.public_key)).map_err(bad)
}

/// `ResetCheck` (protocol.ts): the key blob's recovery slot and rev (never its login slot), the
/// passkeys that unlock, whether two-step sign-in is on.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResetCheck {
    keys: Option<ResetKeys>,
    /// The account's sharing public key: a passkey's master key must derive it.
    #[cfg(feature = "screens")]
    #[serde(default)]
    public_key: Option<String>,
    #[serde(default)]
    passkeys: u64,
    #[serde(default)]
    two_step: bool,
}

#[derive(Deserialize)]
struct ResetKeys {
    recovery: RecoverySlot,
    rev: u64,
}

/// `checkPasswordReset`: `invalid_token` for a link that doesn't work.
async fn check_reset(api: &Api, token: &str, email: &str) -> Result<ResetCheck, Failure> {
    // In the body, not the URL: a token in a query lands in a proxy's access log.
    let body = json!({ "token": token, "email": email });
    let json = api
        .ok(Method::Post, "/auth/password/reset/check", Some(&body))
        .await?;
    serde_json::from_value(json).map_err(|_| Failure::code("bad_answer"))
}

/// `unwrapRecoverySlot` with the typed key: the master key, or `wrong_recovery_key` (it doesn't
/// open the slot) or `malformed_recovery_key` (it can't be one: not 32 letters and digits).
fn open_with_recovery_key(
    slot: &RecoverySlot,
    recovery_key: &Password,
) -> Result<Zeroizing<Vec<u8>>, Failure> {
    unwrap_recovery_slot(slot, &recovery_key.0).map_err(|e| match e {
        KeyError::WrongRecoveryKey => Failure::code("wrong_recovery_key"),
        KeyError::MalformedRecoveryKey => Failure::code("malformed_recovery_key"),
        other => key_failure(&other),
    })
}

/// What [`Event::ResetPassword`] brings.
struct Reset<'a> {
    token: &'a str,
    email: &'a str,
    password: &'a Password,
    recovery_key: Option<&'a Password>,
    start_over: bool,
    code: Option<&'a Sensitive>,
    /// The master key a passkey opened for this link ([`Event::ResetPasskey`]).
    passkey: bool,
}

/// `ResetPassword.svelte`'s `save` with `api.resetPassword`: the check again (the recovery slot
/// and its rev), the master key from the recovery key, the new password's keys and the master
/// key wrapped with them; then signed in as [`sign_in`] ends, so the new login slot opens it.
async fn reset_password(ctx: &mut Ctx, reset: &Reset<'_>) -> Result<Outcome, Failure> {
    // Starting over or with the recovery key, a passkey's master key isn't needed: it goes now,
    // whether or not this reset goes through.
    if !reset.passkey || reset.start_over {
        *ctx.reset_key.borrow_mut() = None;
    }
    check_new_password(reset.password)?;
    let check = check_reset(&ctx.api, reset.token, reset.email).await?;
    // Asked before the password's Argon2id: the server would refuse the same.
    let mut via_passkey = None;
    let opened = match (&check.keys, reset.start_over) {
        (Some(keys), false) if reset.passkey => {
            let held = ctx.reset_key.borrow();
            let Some(held) = held.as_ref().filter(|k| *k.token == *reset.token) else {
                return Err(Failure::code("keys_required"));
            };
            via_passkey = Some(held.passkey.clone());
            Some((held.master_key.clone(), keys))
        }
        (Some(keys), false) => {
            let Some(recovery_key) = reset.recovery_key else {
                return Err(Failure::code("keys_required"));
            };
            Some((open_with_recovery_key(&keys.recovery, recovery_key)?, keys))
        }
        _ => None,
    };
    // A blank code is no code (the web leaves an empty one out).
    let code = reset
        .code
        .map(|c| c.expose().trim())
        .filter(|c| !c.is_empty());
    if check.two_step && code.is_none() {
        return Err(Failure::code("code_required"));
    }
    if reset.start_over {
        refuse_kept(ctx).await?;
    }
    let params = server_params(&ctx.api, reset.email).await?;
    let (fresh, send_kdf) =
        new_password_keys(&ctx.api, reset.email, reset.password, params.as_ref()).await?;
    let mut body = Map::new();
    body.insert("token".into(), reset.token.into());
    body.insert("email".into(), reset.email.into());
    body.insert("password".into(), fresh.now.auth_key.clone().into());
    if send_kdf {
        let kdf = serde_json::to_value(fresh.kdf).map_err(|_| Failure::code("encode"))?;
        body.insert("kdf".into(), kdf);
    }
    if let Some((master_key, keys)) = &opened {
        let slot = wrap_with_login_key(
            &mut ctx.rng,
            master_key.as_slice(),
            fresh.now.wrap_key.as_slice(),
            &fresh.kdf,
        )
        .map_err(|e| key_failure(&e))?;
        // The recovery slot goes back as it came: the server refuses another.
        let blob = KeyBlob {
            v: Num,
            passphrase: UnlockSlot::Login(slot),
            recovery: keys.recovery.clone(),
        };
        body.insert("keys".into(), json!({ "blob": blob, "rev": keys.rev }));
    }
    if reset.start_over {
        body.insert("startOver".into(), true.into());
    }
    // The passkey that opened the data stays; the reset removes the others.
    if let Some(passkey) = via_passkey {
        body.insert("passkey".into(), passkey.into());
    }
    if let Some(code) = code {
        body.insert("code".into(), code.into());
    }
    body.insert("app".into(), true.into());
    let answer = ctx
        .api
        .ok(
            Method::Post,
            "/auth/password/reset",
            Some(&Value::Object(body)),
        )
        .await?;
    // Started over: the server deleted the data and made a new, empty account under a new id.
    // What this device holds is the old account's (or another's): it goes now, before the new
    // keys bind the device, and only now, so a reset that fails (offline, a wrong code) keeps it.
    if reset.start_over {
        open_engine(ctx).await;
        stop_engine(ctx);
        clear(ctx).await;
    }
    *ctx.reset_key.borrow_mut() = None;
    let revoked = answer
        .get("revoked")
        .and_then(|r| serde_json::from_value::<Revoked>(r.clone()).ok());
    let mut outcome = signed_in(ctx, fresh, None, None, &answer).await?;
    if let Outcome::SignedIn { revoked: slot, .. } = &mut outcome {
        *slot = revoked;
    }
    Ok(outcome)
}
