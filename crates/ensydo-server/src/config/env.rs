//! The server's own settings and their names: a port of `apps/server/src/env.ts`.

use std::collections::BTreeMap;

/// The environment as a map; a variable that is `undefined` in TS is absent here: `Env`.
pub type Env = BTreeMap<String, String>;

/// The prefix of the app's own variables (`ENSYDO_APP_URL`): `ENV_PREFIX` in
/// `packages/core/src/app-env.ts`.
pub const ENV_PREFIX: &str = "ENSYDO_";

/// The server's own settings, set as `ENV_PREFIX` + name; the code reads them by the bare name:
/// `APP_SETTINGS`.
pub const APP_SETTINGS: &[&str] = &[
    "APP_URL",
    "DATABASE_CA",
    "PASSWORD_SIGNUP",
    "EMAILS_VERIFIED",
    "USER_DISCOVERY",
    "AUTH_MAILS_PER_HOUR",
    "SETUP_TOKEN",
    "VAPID_SUBJECT",
    "STATIC_DIR",
    "FILES_DIR",
    "MAX_FILE_MB",
    "QUOTA_MB",
    "FILES_S3_ENDPOINT",
    "FILES_S3_BUCKET",
    "FILES_S3_ACCESS_KEY_ID",
    "FILES_S3_SECRET_ACCESS_KEY",
    "FILES_S3_REGION",
    "FILES_S3_SESSION_TOKEN",
    "SMTP_URL",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_SECURITY",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
    "SMTP_FROM",
    "SMTP_FROM_NAME",
    "SMTP_REPLY_TO",
    "TELEMETRY_DEFAULT",
    "USAGE_STATS",
    "LOG_FORMAT",
    "CALENDAR_ALLOW_HOSTS",
    "FCM_SERVICE_ACCOUNT",
    "FCM_SERVICE_ACCOUNT_FILE",
    "ANDROID_CERT_SHA256",
    "ANDROID_APP_LINK_LOGIN",
    "ANDROID_PLAY",
    "ANDROID_RELEASES",
    "ANDROID_RELEASES_TOKEN",
    "DATA_KEY",
    "MIGRATE_ON_START",
    "PASSKEY_ORIGINS",
    "TRUSTED_PROXIES",
    "PROXY_ONLY",
    "OPERATOR_NAME",
    "OPERATOR_EMAIL",
    "BILLING",
    "BILLING_PRICES",
    "CREEM_API_KEY",
    "CREEM_WEBHOOK_SECRET",
    "CREEM_PRODUCTS",
    "PLAY_SERVICE_ACCOUNT",
    "PLAY_SERVICE_ACCOUNT_FILE",
    "PLAY_PACKAGE",
    "PLAY_PRODUCTS",
    "PLAY_PUSH_AUDIENCE",
    "PLAY_PUSH_SERVICE_ACCOUNT",
    "TRIAL_DAYS",
    "TRIAL_KEEP_DAYS",
    "TRIAL_FILES_MB",
    "TRIAL_DAILY_CAP",
    "SUPPORT",
    "SUPPORT_URL",
    "FEEDBACK",
    "MODEL_URL",
    "MODEL_DIR",
    "DOWNLOADS_S3_BUCKET",
    "DOWNLOADS_S3_ENDPOINT",
    "DOWNLOADS_S3_REGION",
    "DOWNLOADS_S3_ACCESS_KEY_ID",
    "DOWNLOADS_S3_SECRET_ACCESS_KEY",
    "DOWNLOADS_S3_SESSION_TOKEN",
    "PROFILE",
    "VERSION",
    "BUILD",
];

/// Settings that must be set with `PROFILE=hosted`, because their defaults suit a self-hoster:
/// `HOSTED_REQUIRED`.
pub const HOSTED_REQUIRED: &[&str] = &[
    "PASSWORD_SIGNUP",
    "EMAILS_VERIFIED",
    "USER_DISCOVERY",
    "TELEMETRY_DEFAULT",
    "BILLING",
    "SUPPORT",
    "TRUSTED_PROXIES",
    "OPERATOR_NAME",
    "OPERATOR_EMAIL",
];

/// Whether a bare name is a removed setting: `REMOVED_SETTINGS`
/// (`/^(OIDC_[A-Z0-9_]+|PASSWORD_LOGIN|COOKIE_SECRET)$/`).
#[must_use]
pub fn is_removed_setting(name: &str) -> bool {
    name == "PASSWORD_LOGIN"
        || name == "COOKIE_SECRET"
        || name
            .strip_prefix("OIDC_")
            .is_some_and(|rest| !rest.is_empty() && rest.chars().all(is_name_char))
}

fn is_name_char(c: char) -> bool {
    c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_'
}

/// The variable to set for a setting: `envName('APP_URL')` is `ENSYDO_APP_URL`: `envName`.
#[must_use]
pub fn env_name(setting: &str) -> String {
    format!("{ENV_PREFIX}{setting}")
}

/// A message about settings with the names people set (`APP_URL is invalid` becomes
/// `ENSYDO_APP_URL is invalid`): `withEnvNames`.
#[must_use]
pub fn with_env_names(message: &str) -> String {
    let mut names: Vec<&str> = APP_SETTINGS.to_vec();
    // Longest first, as the regex alternation is (a stable sort, like JS's).
    names.sort_by_key(|name| std::cmp::Reverse(name.len()));
    let mut out = String::with_capacity(message.len() + 16);
    let mut previous: Option<char> = None;
    let mut rest = message;
    while let Some(c) = rest.chars().next() {
        if !previous.is_some_and(is_name_char) {
            let found = names.iter().find_map(|name| {
                let after = rest.strip_prefix(*name)?;
                (!after.chars().next().is_some_and(is_name_char)).then_some((*name, after))
            });
            if let Some((name, after)) = found {
                out.push_str(ENV_PREFIX);
                out.push_str(name);
                previous = name.chars().last();
                rest = after;
                continue;
            }
        }
        out.push(c);
        previous = Some(c);
        rest = rest.get(c.len_utf8()..).unwrap_or("");
    }
    out
}

/// The environment with the server's settings under their bare names, from `ENV_PREFIX` + name
/// only (the names without it aren't read): `appEnv`.
#[must_use]
pub fn app_env(raw: &Env) -> Env {
    let mut env = raw.clone();
    for name in APP_SETTINGS {
        match raw.get(&env_name(name)) {
            Some(value) => {
                env.insert((*name).to_string(), value.clone());
            }
            None => {
                env.remove(*name);
            }
        }
    }
    env
}

/// The removed settings `raw` still sets, by the names people set (`ENSYDO_OIDC_ISSUER`), in
/// key order (TS: insertion order): `removedSettings`.
#[must_use]
pub fn removed_settings(raw: &Env) -> Vec<String> {
    raw.iter()
        .filter(|(key, value)| {
            key.strip_prefix(ENV_PREFIX).is_some_and(is_removed_setting)
                && !super::js::trim(value).is_empty()
        })
        .map(|(key, _)| key.clone())
        .collect()
}
