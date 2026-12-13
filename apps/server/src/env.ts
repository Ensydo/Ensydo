import { ENV_PREFIX } from '@ensydo/core';

export type Env = Record<string, string | undefined>;

/**
 * The server's own settings, set as ENV_PREFIX + name (`ENSYDO_APP_URL`); the code reads them by the
 * bare name (`env.APP_URL`). The rest keep their usual names: DATABASE_URL, PORT, HOST, TZ,
 * NODE_ENV, OTEL_*.
 */
export const APP_SETTINGS = [
  'APP_URL',
  'DATABASE_CA',
  'PASSWORD_SIGNUP',
  'EMAILS_VERIFIED',
  'USER_DISCOVERY',
  'AUTH_MAILS_PER_HOUR',
  'SETUP_TOKEN',
  'VAPID_SUBJECT',
  'STATIC_DIR',
  'FILES_DIR',
  'MAX_FILE_MB',
  'QUOTA_MB',
  'FILES_S3_ENDPOINT',
  'FILES_S3_BUCKET',
  'FILES_S3_ACCESS_KEY_ID',
  'FILES_S3_SECRET_ACCESS_KEY',
  'FILES_S3_REGION',
  'FILES_S3_SESSION_TOKEN',
  'SMTP_URL',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURITY',
  'SMTP_USERNAME',
  'SMTP_PASSWORD',
  'SMTP_FROM',
  'SMTP_FROM_NAME',
  'SMTP_REPLY_TO',
  'TELEMETRY_DEFAULT',
  'USAGE_STATS',
  'LOG_FORMAT',
  'CALENDAR_ALLOW_HOSTS',
  'FCM_SERVICE_ACCOUNT',
  'FCM_SERVICE_ACCOUNT_FILE',
  'ANDROID_CERT_SHA256',
  'ANDROID_APP_LINK_LOGIN',
  'ANDROID_PLAY',
  'ANDROID_RELEASES',
  'ANDROID_RELEASES_TOKEN',
  'DATA_KEY',
  'MIGRATE_ON_START',
  'PASSKEY_ORIGINS',
  'TRUSTED_PROXIES',
  'PROXY_ONLY',
  'OPERATOR_NAME',
  'OPERATOR_EMAIL',
  'BILLING',
  'BILLING_PRICES',
  'CREEM_API_KEY',
  'CREEM_WEBHOOK_SECRET',
  'CREEM_PRODUCTS',
  'PLAY_SERVICE_ACCOUNT',
  'PLAY_SERVICE_ACCOUNT_FILE',
  'PLAY_PACKAGE',
  'PLAY_PRODUCTS',
  'PLAY_PUSH_AUDIENCE',
  'PLAY_PUSH_SERVICE_ACCOUNT',
  'TRIAL_DAYS',
  'TRIAL_KEEP_DAYS',
  'TRIAL_FILES_MB',
  'TRIAL_DAILY_CAP',
  'SUPPORT',
  'SUPPORT_URL',
  'FEEDBACK',
  'MODEL_URL',
  'MODEL_DIR',
  'DOWNLOADS_S3_BUCKET',
  'DOWNLOADS_S3_ENDPOINT',
  'DOWNLOADS_S3_REGION',
  'DOWNLOADS_S3_ACCESS_KEY_ID',
  'DOWNLOADS_S3_SECRET_ACCESS_KEY',
  'DOWNLOADS_S3_SESSION_TOKEN',
  'PROFILE',
  'VERSION',
  'BUILD',
] as const;

export type AppSetting = (typeof APP_SETTINGS)[number];

/**
 * Settings whose default suits a self-hoster but would be wrong on Ensydo's own servers (privacy,
 * who can sign up, payments). With PROFILE=hosted the server doesn't start while one is unset, so
 * a variable dropped from the deploy can't silently fall back to its default (SxR3PXan).
 */
export const HOSTED_REQUIRED = [
  'PASSWORD_SIGNUP',
  'EMAILS_VERIFIED',
  'USER_DISCOVERY',
  'TELEMETRY_DEFAULT',
  'BILLING',
  'SUPPORT',
  'TRUSTED_PROXIES',
  'OPERATOR_NAME',
  'OPERATOR_EMAIL',
] as const satisfies readonly AppSetting[];

/**
 * Settings that did something once and are ignored now: single sign-on's (OIDC_ISSUER, OIDC_2_...,
 * removed, docs/removed/oidc.md), PASSWORD_LOGIN (always on) and COOKIE_SECRET (it
 * signed single sign-on's login cookie). The startup log names them (configWarnings).
 */
export const REMOVED_SETTINGS = /^(OIDC_[A-Z0-9_]+|PASSWORD_LOGIN|COOKIE_SECRET)$/;

/** The variable to set for a setting: `envName('APP_URL')` is `ENSYDO_APP_URL`. */
export const envName = (setting: AppSetting): string => ENV_PREFIX + setting;

const settingPattern = new RegExp(
  `(?<![A-Z0-9_])(${[...APP_SETTINGS].sort((a, b) => b.length - a.length).join('|')})(?![A-Z0-9_])`,
  'g',
);

/** A message about settings with the names people set: `APP_URL is invalid` → `ENSYDO_APP_URL is invalid`. */
export const withEnvNames = (message: string): string =>
  message.replace(settingPattern, (name) => ENV_PREFIX + name);

/**
 * The environment with the server's settings under their bare names, from ENV_PREFIX + name only
 * (the names without it aren't read).
 */
export function appEnv(raw: Env): { env: Env } {
  const env: Env = { ...raw };
  for (const name of APP_SETTINGS) {
    const value = raw[envName(name)];
    if (value !== undefined) env[name] = value;
    else delete env[name];
  }
  return { env };
}

/** The removed settings `raw` still sets, by the names people set (`ENSYDO_OIDC_ISSUER`). */
export const removedSettings = (raw: Env): string[] =>
  Object.keys(raw).filter(
    (key) =>
      key.startsWith(ENV_PREFIX) &&
      REMOVED_SETTINGS.test(key.slice(ENV_PREFIX.length)) &&
      !!raw[key]?.trim(),
  );

/** One setting from the process environment (for code outside loadConfig, e.g. VERSION). */
export const appSetting = (name: AppSetting): string | undefined => appEnv(process.env).env[name];
