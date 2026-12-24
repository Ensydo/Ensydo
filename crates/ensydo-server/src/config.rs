//! The server's settings, from the environment (their names are in
//! `env`). The app's own variables carry `ENV_PREFIX` (`ENSYDO_APP_URL`); the code
//! and the comments here use their bare names.
//!
//! Everything is a pure function over an [`Env`] map: `main` collects the process environment
//! and passes it in, and a `*_FILE` setting is read through the `read_file` callback.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use url::Url;

use crate::data_key::{DataKey, MAKE_DATA_KEY};
use crate::net::Networks;

pub mod env;
pub(crate) mod js;
#[cfg(test)]
mod tests;

pub use env::{
    APP_SETTINGS, ENV_PREFIX, Env, HOSTED_REQUIRED, app_env, env_name, is_removed_setting,
    removed_settings, with_env_names,
};

/// How a `*_FILE` setting's file is read (`readFileSync(file, 'utf8')` in TS).
pub type ReadFile<'a> = dyn Fn(&str) -> std::io::Result<String> + 'a;

/// Where Support Ensydo goes unless `SUPPORT_URL` says otherwise: `DEFAULT_SUPPORT_URL`.
pub const DEFAULT_SUPPORT_URL: &str = "https://app.ensydo.com/support";

/// The certificate the official Android app is signed with: `RELEASE_CERT_SHA256`.
pub const RELEASE_CERT_SHA256: &str = "51:7E:9F:17:FA:89:55:5C:F0:1E:86:15:85:3F:4A:90:96:FA:A6:B1:ED:E4:7D:43:49:E9:94:3A:D5:5B:28:4C";

/// The earlier key the app was signed with: `OLD_RELEASE_CERT_SHA256`.
pub const OLD_RELEASE_CERT_SHA256: &str = "58:A7:B1:D8:96:65:4A:1C:66:7A:6C:CE:BA:3E:83:7C:08:68:3C:69:27:6E:0B:7D:95:F0:D8:1F:FD:2F:DA:8E";

/// Where the official Android app is released (`REPO` in `packages/kernel/src/data/forge.ts`):
/// `RELEASES_REPO`.
pub const RELEASES_REPO: &str = "https://github.com/Ensydo/Ensydo";

/// The Android app's application ID: `ANDROID_PACKAGE`.
pub const ANDROID_PACKAGE: &str = "com.ensydo.app";

/// The host the official Android app verifies App Links for: `APP_LINK_HOST`.
pub const APP_LINK_HOST: &str = "app.ensydo.com";

/// An error in the settings; its message names settings as people set them
/// (`ENSYDO_APP_URL`): `ConfigError`.
#[derive(Debug, thiserror::Error, Clone, PartialEq, Eq)]
#[error("{0}")]
pub struct ConfigError(String);

impl ConfigError {
    /// `new ConfigError(message)`: the message gets `withEnvNames`.
    #[must_use]
    pub fn new(message: impl AsRef<str>) -> Self {
        Self(with_env_names(message.as_ref()))
    }
}

type Result<T> = std::result::Result<T, ConfigError>;

struct Redacted;
impl fmt::Debug for Redacted {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

/// Who may create an account: `Signup`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signup {
    /// Anyone who can sign in that way.
    Open,
    /// Who an admin invited.
    Invite,
}

/// `USER_DISCOVERY`: `'auto' | 'on' | 'off'`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserDiscovery {
    /// On unless the server proves emails.
    Auto,
    /// Always.
    On,
    /// Never.
    Off,
}

/// A price's period: `BillingPrice['id']`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum PriceId {
    /// `month`
    Month,
    /// `year`
    Year,
}

impl PriceId {
    /// The name in the settings and prices.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Month => "month",
            Self::Year => "year",
        }
    }

    fn parse(s: &str) -> Option<Self> {
        match s {
            "month" => Some(Self::Month),
            "year" => Some(Self::Year),
            _ => None,
        }
    }
}

/// `BillingPrice`.
#[derive(Debug, Clone, PartialEq)]
pub struct BillingPrice {
    /// `id`
    pub id: PriceId,
    /// In the currency's main unit, e.g. 4 for 4 EUR.
    pub amount: f64,
    /// ISO 4217, e.g. EUR.
    pub currency: String,
}

/// A store's product for a price: the value type of `StoreProducts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreProduct {
    /// The product.
    pub product: String,
    /// The base plan (Play).
    pub plan: Option<String>,
}

/// Our price to a store's product: `StoreProducts`.
pub type StoreProducts = BTreeMap<PriceId, StoreProduct>;

/// A service account's key: what `FcmConfig['credentials']` and `PlayConfig['credentials']` hold.
#[derive(Clone, PartialEq, Eq)]
pub struct ServiceCredentials {
    /// `client_email`
    pub client_email: String,
    /// `private_key`
    pub private_key: String,
}

impl fmt::Debug for ServiceCredentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServiceCredentials")
            .field("client_email", &self.client_email)
            .field("private_key", &Redacted)
            .finish()
    }
}

/// Wakes the Play build of the Android app through FCM: `FcmConfig` (`wake.ts`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FcmConfig {
    /// `projectId`
    pub project_id: String,
    /// `credentials`
    pub credentials: ServiceCredentials,
}

/// The GitHub repo with the Android app's releases: `ReleasesConfig` (`releases.ts`).
#[derive(Clone, PartialEq, Eq)]
pub struct ReleasesConfig {
    /// The repo's web URL.
    pub repo: Url,
    /// `ANDROID_RELEASES_TOKEN`, for a private repo.
    pub token: Option<String>,
}

impl fmt::Debug for ReleasesConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ReleasesConfig")
            .field("repo", &self.repo.as_str())
            .field("token", &self.token.as_ref().map(|_| Redacted))
            .finish()
    }
}

/// Creem, the web's merchant of record: `CreemConfig`.
#[derive(Clone, PartialEq, Eq)]
pub struct CreemConfig {
    /// `CREEM_API_KEY`
    pub api_key: String,
    /// `CREEM_WEBHOOK_SECRET`
    pub webhook_secret: String,
    /// `CREEM_PRODUCTS`
    pub products: BTreeMap<PriceId, String>,
    /// `https://api.creem.io`, or the test API for a test key.
    pub api_base: Url,
}

impl fmt::Debug for CreemConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CreemConfig")
            .field("api_key", &Redacted)
            .field("webhook_secret", &Redacted)
            .field("products", &self.products)
            .field("api_base", &self.api_base.as_str())
            .finish()
    }
}

/// Play's real-time notifications: `PlayConfig['push']`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayPush {
    /// `PLAY_PUSH_AUDIENCE`, default `<APP_URL>/api/billing/google`.
    pub audience: String,
    /// `PLAY_PUSH_SERVICE_ACCOUNT`
    pub service_account: String,
}

/// Google Play Billing: `PlayConfig`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayConfig {
    /// `PLAY_PACKAGE`
    pub package_name: String,
    /// `PLAY_SERVICE_ACCOUNT(_FILE)`
    pub credentials: ServiceCredentials,
    /// `PLAY_PRODUCTS`
    pub products: StoreProducts,
    /// `push`
    pub push: PlayPush,
}

/// Where the web checkout goes: `BillingConfig['provider']`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BillingProvider {
    /// The placeholder.
    Sandbox,
    /// Creem.
    Creem,
}

/// The free trial: `TrialConfig` (`TRIAL_DAYS`, `TRIAL_KEEP_DAYS`, `TRIAL_FILES_MB`,
/// `TRIAL_DAILY_CAP`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrialConfig {
    /// How long a trial lasts (14); 0: no trials.
    pub days: u64,
    /// How long the server copy stays after a trial that ended without a plan (7).
    pub keep_days: u64,
    /// Attachments the lists of an account on its trial may hold (250 MB).
    pub files_bytes: u64,
    /// New trials a day on the whole server; 0: no cap.
    pub daily_cap: u64,
}

/// Paid sync: `BillingConfig`.
#[derive(Debug, Clone, PartialEq)]
pub struct BillingConfig {
    /// `provider`
    pub provider: BillingProvider,
    /// `creem`
    pub creem: Option<CreemConfig>,
    /// `play`
    pub play: Option<PlayConfig>,
    /// `BILLING=skip`: a checkout gives the plan at once.
    pub skip_payment: bool,
    /// `prices`
    pub prices: Vec<BillingPrice>,
    /// `trial`
    pub trial: TrialConfig,
}

/// Support Ensydo on servers without billing: `Config['donate']`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Donate {
    /// Where it goes.
    pub url: String,
}

/// An S3-compatible bucket: `S3Config`.
#[derive(Clone, PartialEq, Eq)]
pub struct S3Config {
    /// The endpoint (path-style requests).
    pub endpoint: Url,
    /// `bucket`
    pub bucket: String,
    /// The region; `auto` by default.
    pub region: String,
    /// `accessKeyId`
    pub access_key_id: String,
    /// `secretAccessKey`
    pub secret_access_key: String,
    /// `sessionToken`, for temporary credentials.
    pub session_token: Option<String>,
}

impl fmt::Debug for S3Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("S3Config")
            .field("endpoint", &self.endpoint.as_str())
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("access_key_id", &Redacted)
            .field("secret_access_key", &Redacted)
            .field(
                "session_token",
                &self.session_token.as_ref().map(|_| Redacted),
            )
            .finish()
    }
}

/// Attachments: `FilesConfig`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilesConfig {
    /// `FILES_DIR`
    pub dir: String,
    /// An S3 bucket instead of the disk.
    pub s3: Option<S3Config>,
    /// Largest file, before encryption.
    pub max_file_bytes: u64,
    /// What one user's files may add up to.
    pub quota_bytes: u64,
    /// With billing on: the quota of an account on its free trial alone.
    pub trial_quota_bytes: Option<u64>,
    /// How many files one user may hold (the default limit when unset).
    pub max_files: Option<u64>,
    /// How many lists one user may own (the default limit when unset).
    pub max_lists: Option<u64>,
}

/// The full OTLP/HTTP URL per signal: `TelemetryConfig['endpoints']`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OtlpEndpoints {
    /// `traces`
    pub traces: Option<String>,
    /// `logs`
    pub logs: Option<String>,
    /// `metrics`
    pub metrics: Option<String>,
}

impl OtlpEndpoints {
    fn is_empty(&self) -> bool {
        self.traces.is_none() && self.logs.is_none() && self.metrics.is_none()
    }
}

/// OpenTelemetry: `TelemetryConfig`.
#[derive(Clone, PartialEq, Eq)]
pub struct TelemetryConfig {
    /// `endpoints`
    pub endpoints: OtlpEndpoints,
    /// `OTEL_EXPORTER_OTLP_HEADERS`
    pub headers: BTreeMap<String, String>,
    /// `serviceName`
    pub service_name: String,
    /// `TELEMETRY_DEFAULT`, for users who haven't chosen.
    pub default_on: bool,
}

impl fmt::Debug for TelemetryConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TelemetryConfig")
            .field("endpoints", &self.endpoints)
            .field("headers", &self.headers.keys().collect::<Vec<_>>())
            .field("service_name", &self.service_name)
            .field("default_on", &self.default_on)
            .finish()
    }
}

/// A login for the mail server: `MailConfig['transport'].auth`.
#[derive(Clone, PartialEq, Eq)]
pub struct MailAuth {
    /// `user`
    pub user: String,
    /// `pass`
    pub pass: String,
}

impl fmt::Debug for MailAuth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MailAuth")
            .field("user", &self.user)
            .field("pass", &Redacted)
            .finish()
    }
}

/// How mail is sent: `MailConfig['transport']`.
#[derive(Clone, PartialEq, Eq)]
pub enum MailTransport {
    /// An `smtp(s)://` URL (`SMTP_URL`).
    Url(String),
    /// The server's settings.
    Smtp {
        /// `host`
        host: String,
        /// `port`
        port: u16,
        /// TLS from the start (port 465).
        secure: bool,
        /// STARTTLS is a must.
        require_tls: bool,
        /// Never STARTTLS.
        ignore_tls: bool,
        /// `auth`
        auth: Option<MailAuth>,
    },
}

impl fmt::Debug for MailTransport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Url(_) => f.write_str("Url([redacted])"),
            Self::Smtp {
                host,
                port,
                secure,
                require_tls,
                ignore_tls,
                auth,
            } => f
                .debug_struct("Smtp")
                .field("host", host)
                .field("port", port)
                .field("secure", secure)
                .field("require_tls", require_tls)
                .field("ignore_tls", ignore_tls)
                .field("auth", auth)
                .finish(),
        }
    }
}

/// Email: `MailConfig`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MailConfig {
    /// `transport`
    pub transport: MailTransport,
    /// The sender, e.g. `"Ensydo" <ensydo@example.com>`.
    pub from: String,
    /// `SMTP_REPLY_TO`.
    pub reply_to: Option<String>,
}

/// Search by meaning's model: `Config['models']`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ModelsConfig {
    /// `MODEL_URL`
    pub url: Option<String>,
    /// `MODEL_DIR`
    pub dir: Option<String>,
}

/// Who runs this instance: `Config['operator']`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Operator {
    /// `OPERATOR_NAME`
    pub name: Option<String>,
    /// `OPERATOR_EMAIL`
    pub email: Option<String>,
}

/// The server's settings: `Config` (`limits`, which only tests set in TS, is left out).
pub struct Config {
    /// `DATABASE_URL`
    pub database_url: String,
    /// `DATABASE_CA`: the database's TLS certificate (PEM).
    pub database_ca: Option<String>,
    /// Public URL of the app.
    pub app_url: Url,
    /// `PASSWORD_SIGNUP`
    pub password_signup: Signup,
    /// `SETUP_TOKEN`
    pub setup_token: Option<String>,
    /// `HOST`
    pub host: String,
    /// `PORT`
    pub port: u16,
    /// `STATIC_DIR`: the built SPA to serve.
    pub static_dir: Option<String>,
    /// `TRUSTED_PROXIES`
    pub trusted_proxies: Option<Networks>,
    /// `PROXY_ONLY`
    pub proxy_only: bool,
    /// SMTP for emails; unset: no emails.
    pub mail: Option<MailConfig>,
    /// `EMAILS_VERIFIED` (default true).
    pub emails_verified: bool,
    /// `USER_DISCOVERY`
    pub user_discovery: UserDiscovery,
    /// `AUTH_MAILS_PER_HOUR`
    pub auth_mails_per_hour: Option<u64>,
    /// Attachments; unset: none.
    pub files: Option<FilesConfig>,
    /// OpenTelemetry.
    pub telemetry: Option<TelemetryConfig>,
    /// `USAGE_STATS`
    pub usage_stats: bool,
    /// `CALENDAR_ALLOW_HOSTS`
    pub calendar_allow_hosts: Vec<String>,
    /// FCM service account.
    pub fcm: Option<FcmConfig>,
    /// `PASSKEY_ORIGINS`
    pub passkey_origins: Vec<String>,
    /// `ANDROID_CERT_SHA256`
    pub android_cert_fingerprints: Vec<String>,
    /// `ANDROID_APP_LINK_LOGIN`
    pub app_link_login: bool,
    /// `ANDROID_PLAY`
    pub android_play: bool,
    /// `ANDROID_RELEASES`
    pub android_releases: Option<ReleasesConfig>,
    /// The contact in Web Push's VAPID signature.
    pub vapid_subject: String,
    /// The passkeys' RP ID instead of APP_URL's host (e2e tests only; `load_config` leaves it
    /// unset).
    pub passkey_rp_id: Option<String>,
    /// `DATA_KEY`
    pub data_key: DataKey,
    /// `DATA_KEY_OLD`: the key the database has, while it's being changed.
    pub data_key_old: Option<DataKey>,
    /// `MIGRATE_ON_START` (default true).
    pub migrate_on_start: bool,
    /// `OPERATOR_NAME` and `OPERATOR_EMAIL`.
    pub operator: Operator,
    /// Paid sync.
    pub billing: Option<BillingConfig>,
    /// Support Ensydo.
    pub donate: Option<Donate>,
    /// `FEEDBACK`
    pub feedback: bool,
    /// `MODEL_URL` and `MODEL_DIR`.
    pub models: ModelsConfig,
    /// The public downloads bucket (`DOWNLOADS_S3_*`).
    pub downloads: Option<S3Config>,
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("database_url", &Redacted)
            .field("database_ca", &self.database_ca)
            .field("app_url", &self.app_url.as_str())
            .field("password_signup", &self.password_signup)
            .field("setup_token", &self.setup_token.as_ref().map(|_| Redacted))
            .field("host", &self.host)
            .field("port", &self.port)
            .field("static_dir", &self.static_dir)
            .field("trusted_proxies", &self.trusted_proxies)
            .field("proxy_only", &self.proxy_only)
            .field("mail", &self.mail)
            .field("emails_verified", &self.emails_verified)
            .field("user_discovery", &self.user_discovery)
            .field("auth_mails_per_hour", &self.auth_mails_per_hour)
            .field("files", &self.files)
            .field("telemetry", &self.telemetry)
            .field("usage_stats", &self.usage_stats)
            .field("calendar_allow_hosts", &self.calendar_allow_hosts)
            .field("fcm", &self.fcm)
            .field("passkey_origins", &self.passkey_origins)
            .field("android_cert_fingerprints", &self.android_cert_fingerprints)
            .field("app_link_login", &self.app_link_login)
            .field("android_play", &self.android_play)
            .field("android_releases", &self.android_releases)
            .field("vapid_subject", &self.vapid_subject)
            .field("passkey_rp_id", &self.passkey_rp_id)
            .field("data_key", &self.data_key)
            .field("data_key_old", &self.data_key_old)
            .field("migrate_on_start", &self.migrate_on_start)
            .field("operator", &self.operator)
            .field("billing", &self.billing)
            .field("donate", &self.donate)
            .field("feedback", &self.feedback)
            .field("models", &self.models)
            .field("downloads", &self.downloads)
            .finish()
    }
}

fn get<'a>(env: &'a Env, name: &str) -> Option<&'a str> {
    env.get(name).map(String::as_str)
}

/// `env[name]?.trim()`.
fn trimmed<'a>(env: &'a Env, name: &str) -> Option<&'a str> {
    get(env, name).map(js::trim)
}

/// `env[name]?.trim() || undefined`.
fn nonblank<'a>(env: &'a Env, name: &str) -> Option<&'a str> {
    trimmed(env, name).filter(|v| !v.is_empty())
}

fn raw_or_empty<'a>(env: &'a Env, name: &str) -> &'a str {
    get(env, name).unwrap_or("")
}

/// `DATA_KEY`: required, 32 random bytes in base64: `dataKeyOf`.
///
/// # Errors
/// Not set, not base64 or not 32 bytes.
pub fn data_key_of(env: &Env) -> Result<DataKey> {
    let how = format!(
        "make one with `{MAKE_DATA_KEY}` and keep it in a password manager: without it nobody can sign in"
    );
    let Some(value) = nonblank(env, "DATA_KEY") else {
        return Err(ConfigError::new(format!("DATA_KEY is not set: {how}")));
    };
    DataKey::parse(value).map_err(|err| ConfigError::new(format!("DATA_KEY {}: {how}", err.0)))
}

/// `DATA_KEY_OLD`: the key the database has now, set only while it's being changed to `DATA_KEY`.
///
/// # Errors
/// Not base64 or not 32 bytes.
pub fn data_key_old_of(env: &Env) -> Result<Option<DataKey>> {
    nonblank(env, "DATA_KEY_OLD")
        .map(|value| {
            DataKey::parse(value).map_err(|err| {
                ConfigError::new(format!(
                    "DATA_KEY_OLD {}: set it to the key the database has now, or remove it",
                    err.0
                ))
            })
        })
        .transpose()
}

/// Settings that work but probably aren't what was meant, for the startup log: `configWarnings`
/// (`raw` is the process environment, with the prefixed names).
#[must_use]
pub fn config_warnings(config: &Config, raw: &Env) -> Vec<String> {
    let mut warnings = Vec::new();
    let removed = removed_settings(raw);
    if !removed.is_empty() {
        warnings.push(format!(
            "{}: ignored. Single sign-on was removed (2026-11-26); people sign in with email and password, and passkeys",
            removed.join(", ")
        ));
    }
    if config
        .data_key_old
        .as_ref()
        .is_some_and(|old| old.same_secret(&config.data_key))
    {
        warnings.push(
            "DATA_KEY_OLD is the same key as DATA_KEY: nothing is changed. To change the key, set DATA_KEY to the new one"
                .to_string(),
        );
    }
    let local =
        ["localhost", "127.0.0.1", "[::1]"].contains(&config.app_url.host_str().unwrap_or(""));
    if !(config.vapid_subject.starts_with("mailto:") || config.vapid_subject.starts_with("https:"))
        && !local
    {
        warnings.push(format!(
            "APP_URL is {}://, so push services refuse reminders (VAPID subject {}); set VAPID_SUBJECT=mailto:you@example.com",
            config.app_url.scheme(),
            config.vapid_subject
        ));
    }
    match &config.billing {
        Some(b) if b.skip_payment => warnings.push(
            "BILLING=skip: every checkout gives a plan without any payment; only for test servers"
                .to_string(),
        ),
        Some(b) if b.provider == BillingProvider::Sandbox && !local => warnings.push(
            "BILLING=sandbox: anyone signed in can give themselves a plan on the placeholder checkout; only for test instances"
                .to_string(),
        ),
        _ => {}
    }
    warnings.iter().map(|w| with_env_names(w)).collect()
}

/// `SETUP_TOKEN`: 43 characters of base64url, like an invitation's token.
fn setup_token_value(value: Option<&str>) -> Result<Option<String>> {
    let Some(token) = value.map(js::trim).filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    if token.len() != 43
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(ConfigError::new(
            "SETUP_TOKEN must be 32 random bytes in base64url (43 characters): openssl rand -base64 32 | tr '+/' '-_' | tr -d '='",
        ));
    }
    Ok(Some(token.to_string()))
}

fn signup_value(name: &str, value: Option<&str>) -> Result<Signup> {
    let v = value
        .map(|v| js::trim(v).to_lowercase())
        .unwrap_or_default();
    match v.as_str() {
        "" | "open" => Ok(Signup::Open),
        "invite" => Ok(Signup::Invite),
        _ => Err(ConfigError::new(format!(
            "{name} must be open or invite: {}",
            value.unwrap_or("")
        ))),
    }
}

fn discovery_value(name: &str, value: Option<&str>) -> Result<UserDiscovery> {
    let v = value
        .map(|v| js::trim(v).to_lowercase())
        .unwrap_or_default();
    match v.as_str() {
        "" | "auto" => Ok(UserDiscovery::Auto),
        "on" => Ok(UserDiscovery::On),
        "off" => Ok(UserDiscovery::Off),
        _ => Err(ConfigError::new(format!(
            "{name} must be auto, on or off: {}",
            value.unwrap_or("")
        ))),
    }
}

/// `PROFILE=hosted`: every `HOSTED_REQUIRED` setting must be set, and `USER_DISCOVERY` on or off.
fn hosted_profile(env: &Env) -> Result<()> {
    let profile = trimmed(env, "PROFILE")
        .map(str::to_lowercase)
        .unwrap_or_default();
    if profile.is_empty() {
        return Ok(());
    }
    if profile != "hosted" {
        return Err(ConfigError::new(format!(
            "PROFILE must be hosted or unset: {}",
            raw_or_empty(env, "PROFILE")
        )));
    }
    let unset: Vec<&str> = HOSTED_REQUIRED
        .iter()
        .copied()
        .filter(|name| nonblank(env, name).is_none())
        .collect();
    if !unset.is_empty() {
        return Err(ConfigError::new(format!(
            "PROFILE=hosted: {} must be set; their defaults are for self-hosters",
            unset.join(", ")
        )));
    }
    if js::trim(raw_or_empty(env, "USER_DISCOVERY")).to_lowercase() == "auto" {
        return Err(ConfigError::new(
            "PROFILE=hosted: USER_DISCOVERY must be on or off, not auto",
        ));
    }
    Ok(())
}

fn env_flag(env: &Env, name: &str, fallback: bool) -> Result<bool> {
    let value = trimmed(env, name)
        .map(str::to_lowercase)
        .unwrap_or_default();
    match value.as_str() {
        "" => Ok(fallback),
        "1" | "true" | "yes" | "on" => Ok(true),
        "0" | "false" | "no" | "off" => Ok(false),
        _ => Err(ConfigError::new(format!(
            "{name} must be true or false: {}",
            raw_or_empty(env, name)
        ))),
    }
}

/// `DATABASE_CA`, when set: one or more PEM certificates: `databaseCaOf`.
///
/// # Errors
/// It isn't a PEM certificate.
pub fn database_ca_of(env: &Env) -> Result<Option<String>> {
    let Some(ca) = nonblank(env, "DATABASE_CA") else {
        return Ok(None);
    };
    let plain = ca.replace('\r', "");
    let ok = plain
        .strip_prefix("-----BEGIN CERTIFICATE-----\n")
        .and_then(|rest| rest.strip_suffix("\n-----END CERTIFICATE-----"))
        .is_some_and(|middle| !middle.is_empty());
    if !ok {
        return Err(ConfigError::new(
            "DATABASE_CA must be a PEM certificate (-----BEGIN CERTIFICATE----- …)",
        ));
    }
    Ok(Some(ca.to_string()))
}

fn url_of(env: &Env, name: &str) -> Result<Url> {
    let value = raw_or_empty(env, name);
    Url::parse(value).map_err(|_| ConfigError::new(format!("{name} is not a valid URL: {value}")))
}

fn is_http(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// `url.host` in JS: the host name and a port that isn't the scheme's default.
fn js_host(url: &Url) -> String {
    let host = url.host_str().unwrap_or("");
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    }
}

/// `loadConfig`: the settings from the process environment `raw`, with the `*_FILE` settings'
/// files read through `read_file`.
///
/// # Errors
/// The first setting that is missing or invalid, with TS's message.
pub fn load_config(raw: &Env, read_file: &ReadFile<'_>) -> Result<Config> {
    let env = app_env(raw);
    let env = &env;
    hosted_profile(env)?;
    let missing: Vec<&str> = ["DATABASE_URL", "APP_URL"]
        .into_iter()
        .filter(|k| get(env, k).is_none_or(str::is_empty))
        .collect();
    if !missing.is_empty() {
        return Err(ConfigError::new(format!(
            "Missing required environment variables: {}",
            missing.join(", ")
        )));
    }
    let flag = |name: &str, fallback: bool| env_flag(env, name, fallback);
    // Not even parsed when telemetry is off: OTEL_SDK_DISABLED gets a server with a bad URL started.
    let otlp_endpoints = if flag("OTEL_SDK_DISABLED", false)? {
        OtlpEndpoints::default()
    } else {
        otlp_endpoints_of(env)?
    };
    let mail = mail_config(env)?;
    let emails_verified = flag("EMAILS_VERIFIED", true)?;
    if !emails_verified && mail.is_none() {
        return Err(ConfigError::new(
            "EMAILS_VERIFIED=false proves addresses with a code by email: it needs SMTP (SMTP_HOST or SMTP_URL)",
        ));
    }
    let user_discovery = discovery_value("USER_DISCOVERY", get(env, "USER_DISCOVERY"))?;
    if user_discovery == UserDiscovery::Off && mail.is_none() {
        return Err(ConfigError::new(
            "USER_DISCOVERY=off asks people to accept invitations by email: it needs SMTP (SMTP_HOST or SMTP_URL)",
        ));
    }
    let auth_mails_per_hour = match nonblank(env, "AUTH_MAILS_PER_HOUR") {
        None => None,
        Some(_) => {
            let n = js::number(raw_or_empty(env, "AUTH_MAILS_PER_HOUR"));
            if !(js::is_integer(n) && n > 0.0) {
                return Err(ConfigError::new(format!(
                    "AUTH_MAILS_PER_HOUR must be a whole number above 0: {}",
                    raw_or_empty(env, "AUTH_MAILS_PER_HOUR")
                )));
            }
            Some(js::to_u64(n))
        }
    };
    let data_key = data_key_of(env)?;
    let data_key_old = data_key_old_of(env)?;
    let port = get(env, "PORT").map_or(8787.0, js::number);
    if !js::is_integer(port) || port <= 0.0 || port > 65535.0 {
        return Err(ConfigError::new(format!(
            "PORT is invalid: {}",
            raw_or_empty(env, "PORT")
        )));
    }
    let port = js::to_u16(port);
    let app_url = url_of(env, "APP_URL")?;
    let vapid_subject = match nonblank(env, "VAPID_SUBJECT") {
        Some(subject) => {
            if !(subject.starts_with("mailto:") || subject.starts_with("https:")) {
                return Err(ConfigError::new(format!(
                    "VAPID_SUBJECT must be a mailto: or https: URL: {}",
                    raw_or_empty(env, "VAPID_SUBJECT")
                )));
            }
            subject.to_string()
        }
        None => app_url.origin().ascii_serialization(),
    };
    let database_ca = database_ca_of(env)?;
    let password_signup = signup_value("PASSWORD_SIGNUP", get(env, "PASSWORD_SIGNUP"))?;
    let setup_token = setup_token_value(get(env, "SETUP_TOKEN"))?;
    let host = get(env, "HOST").unwrap_or("0.0.0.0").to_string();
    let static_dir = get(env, "STATIC_DIR")
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    let files = match get(env, "FILES_DIR") {
        Some(dir) if !dir.is_empty() => Some(files_config(env)?),
        _ => None,
    };
    let telemetry = if otlp_endpoints.is_empty() {
        None
    } else {
        Some(TelemetryConfig {
            endpoints: otlp_endpoints,
            headers: otlp_headers(get(env, "OTEL_EXPORTER_OTLP_HEADERS"))?,
            service_name: nonblank(env, "OTEL_SERVICE_NAME")
                .unwrap_or("ensydo")
                .to_string(),
            default_on: flag("TELEMETRY_DEFAULT", false)?,
        })
    };
    let usage_stats = flag("USAGE_STATS", false)?;
    let calendar_allow_hosts =
        split_list(raw_or_empty(env, "CALENDAR_ALLOW_HOSTS"), str::to_lowercase);
    let fcm = fcm_config(env, read_file)?;
    let android_cert_fingerprints = split_list(
        &get(env, "ANDROID_CERT_SHA256").map_or_else(
            || format!("{RELEASE_CERT_SHA256},{OLD_RELEASE_CERT_SHA256}"),
            str::to_string,
        ),
        str::to_uppercase,
    );
    let on_app_link_host = js_host(&app_url) == APP_LINK_HOST;
    let app_link_login = flag("ANDROID_APP_LINK_LOGIN", on_app_link_host)?;
    let android_play = flag("ANDROID_PLAY", on_app_link_host)?;
    let android_releases = releases_config(env)?;
    let proxy_only = flag("PROXY_ONLY", false)?;
    let (trusted_proxies, proxy_only) = proxy_config(env, proxy_only)?;
    let migrate_on_start = flag("MIGRATE_ON_START", true)?;
    let feedback = flag("FEEDBACK", on_app_link_host)?;
    let models = models_config(env)?;
    let downloads = downloads_config(env)?;
    let operator = Operator {
        name: nonblank(env, "OPERATOR_NAME").map(str::to_string),
        email: nonblank(env, "OPERATOR_EMAIL").map(str::to_string),
    };
    let passkey_origins = split_list(raw_or_empty(env, "PASSKEY_ORIGINS"), str::to_string);
    let (billing, donate) = billing_config(env, &app_url, read_file)?;
    Ok(with_trial_quota(Config {
        database_url: raw_or_empty(env, "DATABASE_URL").to_string(),
        database_ca,
        app_url,
        password_signup,
        setup_token,
        host,
        port,
        static_dir,
        trusted_proxies,
        proxy_only,
        mail,
        emails_verified,
        user_discovery,
        auth_mails_per_hour,
        files,
        telemetry,
        usage_stats,
        calendar_allow_hosts,
        fcm,
        passkey_origins,
        android_cert_fingerprints,
        app_link_login,
        android_play,
        android_releases,
        vapid_subject,
        passkey_rp_id: None,
        data_key,
        data_key_old,
        migrate_on_start,
        operator,
        billing,
        donate,
        feedback,
        models,
        downloads,
    }))
}

/// `value.split(',').map(f(trim)).filter(Boolean)`: `f` gets the trimmed item.
fn split_list(value: &str, f: impl Fn(&str) -> String) -> Vec<String> {
    value
        .split(',')
        .map(|item| f(js::trim(item)))
        .filter(|item| !item.is_empty())
        .collect()
}

fn models_config(env: &Env) -> Result<ModelsConfig> {
    let url = nonblank(env, "MODEL_URL");
    if let Some(url) = url.filter(|u| !Url::parse(u).is_ok_and(|u| is_http(&u))) {
        return Err(ConfigError::new(format!(
            "MODEL_URL is not an http(s) URL: {url}"
        )));
    }
    Ok(ModelsConfig {
        url: url.map(str::to_string),
        dir: nonblank(env, "MODEL_DIR").map(str::to_string),
    })
}

/// `DOWNLOADS_S3_BUCKET`, with the other `DOWNLOADS_S3_*` each taken from its `FILES_S3_*`
/// namesake when unset.
fn downloads_config(env: &Env) -> Result<Option<S3Config>> {
    let Some(bucket) = nonblank(env, "DOWNLOADS_S3_BUCKET") else {
        return Ok(None);
    };
    let pick = |n: &str| {
        nonblank(env, &format!("DOWNLOADS_S3_{n}"))
            .or_else(|| nonblank(env, &format!("FILES_S3_{n}")))
    };
    let missing: Vec<String> = ["ENDPOINT", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"]
        .into_iter()
        .filter(|n| pick(n).is_none())
        .map(|n| format!("DOWNLOADS_S3_{n}"))
        .collect();
    if !missing.is_empty() {
        return Err(ConfigError::new(format!(
            "Missing for the downloads bucket: {}",
            missing.join(", ")
        )));
    }
    let endpoint = pick("ENDPOINT").unwrap_or("");
    let url = Url::parse(endpoint).ok().filter(is_http).ok_or_else(|| {
        ConfigError::new(format!(
            "DOWNLOADS_S3_ENDPOINT is not an http(s) URL: {endpoint}"
        ))
    })?;
    Ok(Some(S3Config {
        endpoint: url,
        bucket: bucket.to_string(),
        region: pick("REGION").unwrap_or("auto").to_string(),
        access_key_id: pick("ACCESS_KEY_ID").unwrap_or("").to_string(),
        secret_access_key: pick("SECRET_ACCESS_KEY").unwrap_or("").to_string(),
        session_token: pick("SESSION_TOKEN").map(str::to_string),
    }))
}

/// The trial's attachments quota goes with the files' settings: `withTrialQuota`.
fn with_trial_quota(mut config: Config) -> Config {
    if let (Some(files), Some(billing)) = (config.files.as_mut(), config.billing.as_ref()) {
        files.trial_quota_bytes = Some(billing.trial.files_bytes);
    }
    config
}

fn billing_config(
    env: &Env,
    app_url: &Url,
    read_file: &ReadFile<'_>,
) -> Result<(Option<BillingConfig>, Option<Donate>)> {
    let mode =
        get(env, "BILLING").map_or_else(|| "off".to_string(), |v| js::trim(v).to_lowercase());
    if !matches!(mode.as_str(), "off" | "sandbox" | "skip" | "creem") {
        return Err(ConfigError::new(format!(
            "BILLING must be off, sandbox, skip or creem: {}",
            raw_or_empty(env, "BILLING")
        )));
    }
    // Plans for nothing: never on the official server, whatever its config says.
    if mode == "skip" && js_host(app_url) == APP_LINK_HOST {
        return Err(ConfigError::new(format!(
            "BILLING=skip gives plans without payment: never on {APP_LINK_HOST}"
        )));
    }
    let donate_on = env_flag(env, "SUPPORT", true)?;
    let donate_url = nonblank(env, "SUPPORT_URL").unwrap_or(DEFAULT_SUPPORT_URL);
    if Url::parse(donate_url).is_err() {
        return Err(ConfigError::new(format!(
            "SUPPORT_URL is not a URL: {donate_url}"
        )));
    }
    if mode == "off" {
        let donate = donate_on.then(|| Donate {
            url: donate_url.to_string(),
        });
        return Ok((None, donate));
    }
    let prices = billing_prices(get(env, "BILLING_PRICES").unwrap_or("month:4:EUR,year:40:EUR"))?;
    let creem = if mode == "creem" {
        Some(creem_config(env)?)
    } else {
        None
    };
    let play = play_config(env, app_url, read_file)?;
    for p in &prices {
        if creem
            .as_ref()
            .is_some_and(|c| !c.products.contains_key(&p.id))
        {
            return Err(ConfigError::new(format!(
                "CREEM_PRODUCTS has no product for the price {}",
                p.id.as_str()
            )));
        }
        if play
            .as_ref()
            .is_some_and(|c| !c.products.contains_key(&p.id))
        {
            return Err(ConfigError::new(format!(
                "PLAY_PRODUCTS has no product for the price {}",
                p.id.as_str()
            )));
        }
    }
    Ok((
        Some(BillingConfig {
            provider: if mode == "creem" {
                BillingProvider::Creem
            } else {
                BillingProvider::Sandbox
            },
            creem,
            play,
            skip_payment: mode == "skip",
            prices,
            trial: trial_config(env)?,
        }),
        None,
    ))
}

fn creem_config(env: &Env) -> Result<CreemConfig> {
    let api_key = nonblank(env, "CREEM_API_KEY");
    let webhook_secret = nonblank(env, "CREEM_WEBHOOK_SECRET");
    let (Some(api_key), Some(webhook_secret)) = (api_key, webhook_secret) else {
        return Err(ConfigError::new(
            "BILLING=creem needs CREEM_API_KEY and CREEM_WEBHOOK_SECRET",
        ));
    };
    let mut products = BTreeMap::new();
    for (price, rest) in store_list(env, "CREEM_PRODUCTS", 2)? {
        if let Some(product) = rest.into_iter().next() {
            products.insert(price, product);
        }
    }
    let base = if api_key.starts_with("creem_test_") {
        "https://test-api.creem.io"
    } else {
        "https://api.creem.io"
    };
    Ok(CreemConfig {
        api_key: api_key.to_string(),
        webhook_secret: webhook_secret.to_string(),
        products,
        api_base: Url::parse(base).map_err(|e| ConfigError::new(e.to_string()))?,
    })
}

/// `month:a[:b],year:…` as (price, [a, b]); `parts` counts the price too.
fn store_list(env: &Env, name: &str, parts: usize) -> Result<Vec<(PriceId, Vec<String>)>> {
    let Some(raw) = nonblank(env, name) else {
        return Err(ConfigError::new(format!(
            "{name} is needed: month:…,year:…"
        )));
    };
    let shape = if parts == 2 {
        "month|year:<product>"
    } else {
        "month|year:<product>:<base plan>"
    };
    let mut out = Vec::new();
    for p in raw.split(',').map(js::trim).filter(|p| !p.is_empty()) {
        let fields: Vec<&str> = p.split(':').map(js::trim).collect();
        let price = fields.first().and_then(|f| PriceId::parse(f));
        let (true, Some(price)) = (
            fields.len() == parts && fields.iter().all(|f| !f.is_empty()),
            price,
        ) else {
            return Err(ConfigError::new(format!("{name}: \"{p}\" isn't {shape}")));
        };
        out.push((
            price,
            fields.iter().skip(1).map(|f| (*f).to_string()).collect(),
        ));
    }
    let distinct: BTreeSet<PriceId> = out.iter().map(|(price, _)| *price).collect();
    if distinct.len() != out.len() {
        return Err(ConfigError::new(format!("{name} names a price twice")));
    }
    Ok(out)
}

fn play_config(env: &Env, app_url: &Url, read_file: &ReadFile<'_>) -> Result<Option<PlayConfig>> {
    let Some(key) = service_account_key(env, "PLAY_SERVICE_ACCOUNT", read_file)? else {
        return Ok(None);
    };
    let package_name = nonblank(env, "PLAY_PACKAGE");
    let service_account = nonblank(env, "PLAY_PUSH_SERVICE_ACCOUNT");
    let (Some(package_name), Some(service_account)) = (package_name, service_account) else {
        return Err(ConfigError::new(
            "PLAY_SERVICE_ACCOUNT needs PLAY_PACKAGE, PLAY_PRODUCTS and PLAY_PUSH_SERVICE_ACCOUNT",
        ));
    };
    let mut products = StoreProducts::new();
    for (price, rest) in store_list(env, "PLAY_PRODUCTS", 3)? {
        let mut rest = rest.into_iter();
        if let Some(product) = rest.next() {
            products.insert(
                price,
                StoreProduct {
                    product,
                    plan: rest.next(),
                },
            );
        }
    }
    let audience = match nonblank(env, "PLAY_PUSH_AUDIENCE") {
        Some(a) => a.to_string(),
        None => app_url
            .join("/api/billing/google")
            .map_err(|e| ConfigError::new(e.to_string()))?
            .to_string(),
    };
    Ok(Some(PlayConfig {
        package_name: package_name.to_string(),
        credentials: ServiceCredentials {
            client_email: key.client_email,
            private_key: key.private_key,
        },
        products,
        push: PlayPush {
            audience,
            service_account: service_account.to_string(),
        },
    }))
}

fn trial_config(env: &Env) -> Result<TrialConfig> {
    let whole = |name: &str, fallback: f64| -> Result<f64> {
        let value = nonblank(env, name).map_or(fallback, js::number);
        if !js::is_integer(value) || value < 0.0 {
            return Err(ConfigError::new(format!(
                "{name} must be a whole number, 0 or more: {}",
                raw_or_empty(env, name)
            )));
        }
        Ok(value)
    };
    Ok(TrialConfig {
        days: js::to_u64(whole("TRIAL_DAYS", 14.0)?),
        keep_days: js::to_u64(whole("TRIAL_KEEP_DAYS", 7.0)?),
        files_bytes: js::to_u64(whole("TRIAL_FILES_MB", 250.0)? * 1024.0 * 1024.0),
        daily_cap: js::to_u64(whole("TRIAL_DAILY_CAP", 0.0)?),
    })
}

fn billing_prices(raw: &str) -> Result<Vec<BillingPrice>> {
    let mut prices = Vec::new();
    for p in raw.split(',').map(js::trim).filter(|p| !p.is_empty()) {
        let mut fields = p.split(':').map(js::trim);
        let id = fields.next().and_then(PriceId::parse);
        let amount = fields.next().unwrap_or("");
        let currency = fields.next().unwrap_or("");
        let Some(id) = id.filter(|_| is_amount(amount)) else {
            return Err(ConfigError::new(format!(
                "BILLING_PRICES: \"{p}\" isn't month|year:<amount>:<currency>"
            )));
        };
        if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_uppercase()) {
            return Err(ConfigError::new(format!(
                "BILLING_PRICES: \"{p}\" needs a currency like EUR"
            )));
        }
        prices.push(BillingPrice {
            id,
            amount: js::number(amount),
            currency: currency.to_string(),
        });
    }
    if prices.is_empty() {
        return Err(ConfigError::new("BILLING_PRICES is empty"));
    }
    Ok(prices)
}

/// `/^\d+(\.\d{1,2})?$/`
fn is_amount(s: &str) -> bool {
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    match s.split_once('.') {
        None => !s.is_empty() && digits(s),
        Some((int, frac)) => {
            !int.is_empty() && digits(int) && (1..=2).contains(&frac.len()) && digits(frac)
        }
    }
}

fn releases_config(env: &Env) -> Result<Option<ReleasesConfig>> {
    let value = nonblank(env, "ANDROID_RELEASES").unwrap_or(RELEASES_REPO);
    if value.to_lowercase() == "off" {
        return Ok(None);
    }
    let repo = Url::parse(value)
        .map_err(|_| ConfigError::new(format!("ANDROID_RELEASES is not a valid URL: {value}")))?;
    // Only GitHub's release API is read (releases.ts).
    let path = repo.path();
    let path = path
        .strip_suffix(".git/")
        .or_else(|| path.strip_suffix(".git"))
        .unwrap_or(path);
    let segments = path.split('/').filter(|s| !s.is_empty()).count();
    if repo.scheme() != "https"
        || repo.host_str().map(str::to_lowercase).as_deref() != Some("github.com")
        || segments != 2
    {
        return Err(ConfigError::new(format!(
            "ANDROID_RELEASES must be a GitHub repo's web URL (https://github.com/owner/repo) or off: {value}"
        )));
    }
    Ok(Some(ReleasesConfig {
        repo,
        token: nonblank(env, "ANDROID_RELEASES_TOKEN").map(str::to_string),
    }))
}

fn proxy_config(env: &Env, proxy_only: bool) -> Result<(Option<Networks>, bool)> {
    let Some(value) = nonblank(env, "TRUSTED_PROXIES") else {
        if proxy_only {
            return Err(ConfigError::new(
                "PROXY_ONLY needs TRUSTED_PROXIES (the reverse proxy)",
            ));
        }
        return Ok((None, false));
    };
    let networks = Networks::parse(value)
        .map_err(|message| ConfigError::new(format!("TRUSTED_PROXIES: {message}")))?;
    Ok((Some(networks), proxy_only))
}

fn fcm_config(env: &Env, read_file: &ReadFile<'_>) -> Result<Option<FcmConfig>> {
    Ok(
        service_account_key(env, "FCM_SERVICE_ACCOUNT", read_file)?.map(|key| FcmConfig {
            project_id: key.project_id,
            credentials: ServiceCredentials {
                client_email: key.client_email,
                private_key: key.private_key,
            },
        }),
    )
}

struct ServiceAccountKey {
    project_id: String,
    client_email: String,
    private_key: String,
}

/// A Google service account key: the JSON in `name`, or in the file at `<name>_FILE`:
/// `serviceAccountKey`.
fn service_account_key(
    env: &Env,
    name: &str,
    read_file: &ReadFile<'_>,
) -> Result<Option<ServiceAccountKey>> {
    let file = nonblank(env, &format!("{name}_FILE"));
    let mut json = nonblank(env, name).map(str::to_string);
    if let (None, Some(file)) = (&json, file) {
        json = Some(
            read_file(file)
                .map_err(|_| ConfigError::new(format!("{name}_FILE can't be read: {file}")))?,
        );
    }
    let Some(json) = json.filter(|j| !j.is_empty()) else {
        return Ok(None);
    };
    let key: serde_json::Value = serde_json::from_str(&json)
        .map_err(|_| ConfigError::new(format!("{name} is not JSON (the service account key)")))?;
    let field = |k: &str| key.get(k).and_then(serde_json::Value::as_str);
    match (
        field("project_id"),
        field("client_email"),
        field("private_key"),
    ) {
        (Some(p), Some(c), Some(k)) => Ok(Some(ServiceAccountKey {
            project_id: p.to_string(),
            client_email: c.to_string(),
            private_key: k.to_string(),
        })),
        _ => Err(ConfigError::new(format!(
            "{name} needs project_id, client_email and private_key (a service account key)"
        ))),
    }
}

/// Where each signal goes (the OTel spec): `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` as it is, else
/// `OTEL_EXPORTER_OTLP_ENDPOINT` + `/v1/<signal>`: `otlpEndpointsOf`.
fn otlp_endpoints_of(env: &Env) -> Result<OtlpEndpoints> {
    let base = if nonblank(env, "OTEL_EXPORTER_OTLP_ENDPOINT").is_some() {
        let href = url_of(env, "OTEL_EXPORTER_OTLP_ENDPOINT")?.to_string();
        Some(href.trim_end_matches('/').to_string())
    } else {
        None
    };
    let signal = |signal: &str| -> Result<Option<String>> {
        let name = format!("OTEL_EXPORTER_OTLP_{}_ENDPOINT", signal.to_uppercase());
        if nonblank(env, &name).is_some() {
            Ok(Some(url_of(env, &name)?.to_string()))
        } else {
            Ok(base.as_ref().map(|b| format!("{b}/v1/{signal}")))
        }
    };
    Ok(OtlpEndpoints {
        traces: signal("traces")?,
        logs: signal("logs")?,
        metrics: signal("metrics")?,
    })
}

/// `OTEL_EXPORTER_OTLP_HEADERS`: `key=value,key2=value2`, values URL-encoded: `otlpHeaders`.
/// (A malformed `%` escape is a `URIError` crash in TS; here a `ConfigError`.)
fn otlp_headers(value: Option<&str>) -> Result<BTreeMap<String, String>> {
    let mut headers = BTreeMap::new();
    for pair in value.unwrap_or("").split(',') {
        let Some(i) = pair.find('=').filter(|i| *i > 0) else {
            continue;
        };
        let (key, rest) = pair.split_at(i);
        let value = js::trim(rest.get(1..).unwrap_or(""));
        let decoded = js::decode_uri_component(value).ok_or_else(|| {
            ConfigError::new("OTEL_EXPORTER_OTLP_HEADERS has a malformed % escape")
        })?;
        headers.insert(js::trim(key).to_string(), decoded);
    }
    Ok(headers)
}

/// Just the attachments' settings, for the admin CLI (which needs no `APP_URL`):
/// `loadFilesConfig`.
///
/// # Errors
/// An invalid attachments setting.
pub fn load_files_config(raw: &Env) -> Result<Option<FilesConfig>> {
    let env = app_env(raw);
    match get(&env, "FILES_DIR") {
        Some(dir) if !dir.is_empty() => Ok(Some(files_config(&env)?)),
        _ => Ok(None),
    }
}

fn files_config(env: &Env) -> Result<FilesConfig> {
    let mb = |name: &str, fallback: f64| -> Result<u64> {
        let value = get(env, name).map_or(fallback, js::number);
        if value.is_nan() || value <= 0.0 {
            return Err(ConfigError::new(format!(
                "{name} must be a positive number: {}",
                raw_or_empty(env, name)
            )));
        }
        Ok(js::to_u64((value * 1024.0 * 1024.0).floor()))
    };
    Ok(FilesConfig {
        dir: raw_or_empty(env, "FILES_DIR").to_string(),
        s3: s3_config(env)?,
        max_file_bytes: mb("MAX_FILE_MB", 25.0)?,
        quota_bytes: mb("QUOTA_MB", 1024.0)?,
        trial_quota_bytes: None,
        max_files: None,
        max_lists: None,
    })
}

/// `FILES_S3_ENDPOINT`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` (all or none), `_REGION`,
/// `_SESSION_TOKEN`: `s3Config`.
fn s3_config(env: &Env) -> Result<Option<S3Config>> {
    let names = ["ENDPOINT", "BUCKET", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"];
    let values: Vec<Option<&str>> = names
        .iter()
        .map(|n| nonblank(env, &format!("FILES_S3_{n}")))
        .collect();
    if values.iter().all(Option::is_none) {
        return Ok(None);
    }
    let missing: Vec<String> = names
        .iter()
        .zip(&values)
        .filter(|(_, v)| v.is_none())
        .map(|(n, _)| format!("FILES_S3_{n}"))
        .collect();
    if !missing.is_empty() {
        return Err(ConfigError::new(format!(
            "Missing for S3 attachments: {}",
            missing.join(", ")
        )));
    }
    let [
        Some(endpoint),
        Some(bucket),
        Some(access_key_id),
        Some(secret_access_key),
    ] = values.as_slice()
    else {
        return Ok(None);
    };
    let url = Url::parse(endpoint).map_err(|_| {
        ConfigError::new(format!("FILES_S3_ENDPOINT is not a valid URL: {endpoint}"))
    })?;
    Ok(Some(S3Config {
        endpoint: url,
        bucket: (*bucket).to_string(),
        region: nonblank(env, "FILES_S3_REGION")
            .unwrap_or("auto")
            .to_string(),
        access_key_id: (*access_key_id).to_string(),
        secret_access_key: (*secret_access_key).to_string(),
        session_token: nonblank(env, "FILES_S3_SESSION_TOKEN").map(str::to_string),
    }))
}

/// Email: `SMTP_HOST` with `SMTP_PORT`, `SMTP_SECURITY` (starttls, the default; tls; off),
/// `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` and `SMTP_FROM_NAME`; or `SMTP_URL` instead of
/// the host, port and login; `SMTP_REPLY_TO` is where replies go: `mailConfig`.
fn mail_config(env: &Env) -> Result<Option<MailConfig>> {
    let host = nonblank(env, "SMTP_HOST");
    let sender = || -> Result<String> {
        let Some(address) = nonblank(env, "SMTP_FROM") else {
            return Err(ConfigError::new(format!(
                "SMTP_FROM is required with {}",
                if host.is_some() {
                    "SMTP_HOST"
                } else {
                    "SMTP_URL"
                }
            )));
        };
        let name = nonblank(env, "SMTP_FROM_NAME").unwrap_or("Ensydo");
        let name: String = name.chars().filter(|c| *c != '"' && *c != '\\').collect();
        Ok(format!("\"{name}\" <{address}>"))
    };
    let reply_to = || -> Result<Option<String>> {
        let Some(address) = nonblank(env, "SMTP_REPLY_TO") else {
            return Ok(None);
        };
        let part = |s: &str| {
            !s.is_empty()
                && s.chars()
                    .all(|c| !js::is_ws(c) && !matches!(c, '@' | '<' | '>' | '"' | ','))
        };
        match address.split_once('@') {
            Some((local, domain)) if part(local) && part(domain) => Ok(Some(address.to_string())),
            _ => Err(ConfigError::new(format!(
                "SMTP_REPLY_TO is not one email address: {address}"
            ))),
        }
    };
    let Some(host) = host else {
        let url = raw_or_empty(env, "SMTP_URL");
        if url.is_empty() {
            return Ok(None);
        }
        let from = sender()?;
        return Ok(Some(MailConfig {
            transport: MailTransport::Url(url.to_string()),
            from,
            reply_to: reply_to()?,
        }));
    };
    let security = trimmed(env, "SMTP_SECURITY")
        .map(str::to_lowercase)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "starttls".to_string());
    let default_port = match security.as_str() {
        "starttls" => 587.0,
        "tls" => 465.0,
        "off" => 25.0,
        _ => {
            return Err(ConfigError::new(format!(
                "SMTP_SECURITY must be starttls, tls or off: {}",
                raw_or_empty(env, "SMTP_SECURITY")
            )));
        }
    };
    let port = nonblank(env, "SMTP_PORT").map_or(default_port, js::number);
    if !js::is_integer(port) || !(1.0..=65535.0).contains(&port) {
        return Err(ConfigError::new(format!(
            "SMTP_PORT is not a valid port: {}",
            raw_or_empty(env, "SMTP_PORT")
        )));
    }
    let from = sender()?;
    let user = nonblank(env, "SMTP_USERNAME");
    let password = get(env, "SMTP_PASSWORD");
    if user.is_none() && password.is_some_and(|p| !p.is_empty()) {
        return Err(ConfigError::new("SMTP_PASSWORD needs SMTP_USERNAME"));
    }
    Ok(Some(MailConfig {
        transport: MailTransport::Smtp {
            host: host.to_string(),
            port: js::to_u16(port),
            secure: security == "tls",
            require_tls: security == "starttls",
            ignore_tls: security == "off",
            auth: user.map(|user| MailAuth {
                user: user.to_string(),
                pass: password.unwrap_or("").to_string(),
            }),
        },
        from,
        reply_to: reply_to()?,
    }))
}

/// Whether addresses are proven with a code (`EMAILS_VERIFIED=false`; a server without email
/// can't): `provesEmails`.
#[must_use]
pub fn proves_emails(config: &Config) -> bool {
    !config.emails_verified && config.mail.is_some()
}

/// Whether sharing finds people by email: `discoveryOn`.
#[must_use]
pub fn discovery_on(config: &Config) -> bool {
    config.user_discovery == UserDiscovery::On
        || (config.user_discovery != UserDiscovery::Off && !proves_emails(config))
}
