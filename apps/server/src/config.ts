import { isGithub, REPO } from '@ensydo/core/forge';
import { readFileSync } from 'node:fs';
import type { BlockList } from 'node:net';
import { DataKeyError, MAKE_DATA_KEY, parseDataKey, type DataKey } from './data-key';
import { appEnv, HOSTED_REQUIRED, removedSettings, withEnvNames, type Env } from './env';
import { parseNetworks } from './limits';
import type { Limits } from './quotas';
import type { ReleasesConfig } from './releases';
import type { FcmConfig } from './wake';

/**
 * The server's settings, from the environment. The app's own variables carry ENV_PREFIX
 * (`ENSYDO_APP_URL`, see env.ts); the code and the comments here use their bare names.
 */
export interface Config {
  databaseUrl: string;
  /** DATABASE_CA: the database's TLS certificate (PEM) to check its connections against. */
  databaseCa?: string;
  /** Public URL of the app, e.g. https://app.ensydo.com. */
  appUrl: URL;
  /**
   * Who can create an account (PASSWORD_SIGNUP): anyone (`open`), or who an admin invited
   * (`invite`).
   */
  passwordSignup: Signup;
  /**
   * SETUP_TOKEN (R8vNoq7f): while the instance has no admin, the only way to create an account is
   * the join link with this token, and that account becomes the admin (setup-token.ts). Unset: the
   * first account to sign up is the admin.
   */
  setupToken?: string;
  host: string;
  port: number;
  /** Directory of the built SPA to serve; unset in development (Vite serves it). */
  staticDir: string | undefined;
  /**
   * TRUSTED_PROXIES: the reverse proxies whose X-Forwarded-For is believed (limits.ts,
   * `clientIp`); unset: private addresses.
   */
  trustedProxies?: BlockList;
  /** PROXY_ONLY: only trusted proxies (and this host) may connect (`proxyOnly`). */
  proxyOnly?: boolean;
  /** SMTP for emails (SMTP_HOST and the other SMTP_ variables, or SMTP_URL); unset: no emails. */
  mail: MailConfig | undefined;
  /**
   * EMAILS_VERIFIED (default true): an address counts as confirmed as soon as someone types it.
   * false: it's proven with a code mailed to it (email-codes.ts), at sign-up, an email change, and
   * for accounts that still have to; that needs SMTP (`provesEmails`).
   */
  emailsVerified: boolean;
  /**
   * USER_DISCOVERY (yHxA385P): whether sharing finds people by their email. `auto` (the default):
   * off on a server that proves emails (`provesEmails`: a public one), on otherwise. Off, the
   * lookup finds only people in a list with the asker, and an invitation by email waits for the
   * invitee to accept it before keys are exchanged (`discoveryOn`).
   */
  userDiscovery?: 'auto' | 'on' | 'off';
  /**
   * AUTH_MAILS_PER_HOUR (default 300, quotas.ts `authMails`): sign-up codes, resets and "you
   * already have an account" mails the whole server sends an hour (yHxA385P).
   */
  authMailsPerHour?: number;
  /**
   * Attachments (FILES_DIR, set to /data/files in the image; MAX_FILE_MB per file, QUOTA_MB per
   * user); unset: no attachments.
   */
  files: FilesConfig | undefined;
  /** Per-account limits (quotas.ts); tests set lower ones, the server runs on DEFAULT_LIMITS. */
  limits?: Partial<Limits>;
  /**
   * OpenTelemetry (logs, traces, metrics of the server, and what clients send to
   * /api/telemetry): on with OTEL_EXPORTER_OTLP_ENDPOINT or a per-signal
   * OTEL_EXPORTER_OTLP_{TRACES,LOGS,METRICS}_ENDPOINT, off with OTEL_SDK_DISABLED=true.
   */
  telemetry: TelemetryConfig | undefined;
  /**
   * Anonymous usage statistics (USAGE_STATS, pYYOGHqD): the apps ask each device whether to share
   * them, and /api/usage stores them (usage.ts). Off: nobody is asked, /api/usage refuses.
   */
  usageStats: boolean;
  /**
   * Host names external calendars may be fetched from even though they resolve to a private
   * address (CALENDAR_ALLOW_HOSTS, comma-separated; e.g. a Nextcloud on the LAN). Others are
   * blocked, so a calendar link can't reach the server's own network.
   */
  calendarAllowHosts: string[];
  /**
   * Wakes the Play build of the Android app through FCM: the Firebase service account's JSON key
   * (FCM_SERVICE_ACCOUNT, or a file at FCM_SERVICE_ACCOUNT_FILE). Only the app built with that
   * Firebase project can be reached; others use UnifiedPush or their 15-minute sync.
   */
  fcm: FcmConfig | undefined;
  /**
   * Origins besides APP_URL's that may use passkeys (PASSKEY_ORIGINS, comma-separated): the
   * Android app signs in through Credential Manager as `android:apk-key-hash:<hash>`.
   */
  passkeyOrigins: string[];
  /**
   * SHA-256 fingerprints of the certificates the Android app is signed with (ANDROID_CERT_SHA256,
   * comma-separated, `AB:CD:…`; default: the official release key and the one before it). They go
   * into /.well-known/assetlinks.json, so Credential Manager lets the app use this domain's
   * passkeys, and their `android:apk-key-hash:` origins are accepted for passkeys.
   */
  androidCertFingerprints: string[];
  /**
   * The Android app's login comes back through a verified App Link, `APP_URL/api/auth/app-callback`,
   * instead of the `com.ensydo.app://auth` scheme any app can claim (ANDROID_APP_LINK_LOGIN;
   * default: on for APP_LINK_HOST, the only host the official app's manifest verifies).
   */
  appLinkLogin: boolean;
  /**
   * The Android app people install is Ensydo's on Google Play (ANDROID_PLAY; default: on for
   * APP_LINK_HOST): "Get the app" opens its Play listing, and an invitation goes through the
   * install as a one-time handle (join-handles.ts, vRcXnnYn). Off: the APK page (/android).
   */
  androidPlay: boolean;
  /**
   * The GitHub repo with the Android app's releases (ANDROID_RELEASES, its web URL; `off`: none;
   * ANDROID_RELEASES_TOKEN for a private one). The server hands them on to phones
   * (/api/app/..., releases.ts), so the repo needn't be public. Default: the official app's.
   */
  androidReleases: ReleasesConfig | undefined;
  /**
   * The contact in Web Push's VAPID signature: VAPID_SUBJECT (`mailto:` or `https:`), else
   * APP_URL's origin. Push services refuse an http:// one.
   */
  vapidSubject: string;
  /** The passkeys' RP ID instead of APP_URL's host name: only for e2e tests on `localhost`. */
  passkeyRpId?: string;
  /**
   * DATA_KEY (required, NtgnrkXe): seals the emails, login IDs and two-step secrets the server
   * keeps, and keys their lookups (data-key.ts).
   */
  dataKey: DataKey;
  /**
   * Apply migrations at startup (MIGRATE_ON_START, default true). Several instances turn it off
   * and run `cli.js migrate` as a deploy step; the server then refuses to start while any are
   * missing.
   */
  migrateOnStart: boolean;
  /**
   * Who runs this instance, for the privacy note (OPERATOR_NAME, OPERATOR_EMAIL): self-hosters
   * name themselves there. Unset: the note names nobody.
   */
  operator: { name?: string; email?: string };
  /**
   * Paid sync (BILLING, docs/decisions.md): `off` (the default: everything syncs, as on
   * any self-hosted server), `sandbox`, the placeholder provider for development servers and tests, or `skip`,
   * the sandbox whose checkout pays itself (a test server; refused on APP_LINK_HOST, 1agJd0eg). With it
   * on, the lists an account owns sync only while its plan does (billing.ts). BILLING_PRICES:
   * `month:4:EUR,year:40:EUR`, what the app shows.
   */
  billing: BillingConfig | undefined;
  /**
   * Support Ensydo on servers without billing (SUPPORT, `on` by default; SUPPORT_URL where it
   * goes, default DEFAULT_SUPPORT_URL). Undefined: none.
   */
  donate: { url: string } | undefined;
  /**
   * Takes in-app feedback (FEEDBACK; `on` by default only on app.ensydo.com, APP_LINK_HOST):
   * POST /api/feedback and Admin › Feedback (routes/feedback.ts). Self-hosted servers
   * leave it off: their apps' feedback goes to app.ensydo.com.
   */
  feedback: boolean;
  /**
   * Search by meaning's model (n232y15P, wDz2u6d2): `url` is where the apps download it
   * (MODEL_URL, a base URL; its origin joins the CSP's connect-src); `dir` a directory this
   * server serves the files from at /models/ (MODEL_DIR). Without `url` but with `downloads`,
   * the apps download them from that bucket's `models/` with signed links (routes/models.ts).
   */
  models: { url?: string; dir?: string };
  /**
   * The public downloads bucket (DOWNLOADS_S3_*, bbktIlSx): private, files anyone may have but
   * only through short-lived signed links this server hands out, today search by meaning's model
   * under `models/` (routes/models.ts; its origin joins connect-src), later release files. Never
   * user data: attachments and backups keep their own buckets.
   */
  downloads?: S3Config;
}

export interface BillingPrice {
  id: 'month' | 'year';
  /** In the currency's main unit, e.g. 4 for 4 € */
  amount: number;
  /** ISO 4217, e.g. EUR */
  currency: string;
}

/** Our price → a store's product (Play: product + base plan; Apple later: a product ID). */
export type StoreProducts = Partial<Record<BillingPrice['id'], { product: string; plan?: string }>>;

/** Creem, the web's merchant of record (BILLING=creem; billing-creem.ts). */
export interface CreemConfig {
  /** CREEM_API_KEY; a `creem_test_` key talks to Creem's test mode */
  apiKey: string;
  /** CREEM_WEBHOOK_SECRET: signs the webhooks */
  webhookSecret: string;
  /** CREEM_PRODUCTS: `month:prod_…,year:prod_…` */
  products: Record<string, string>;
  /** https://api.creem.io, or https://test-api.creem.io for a test key */
  apiBase: URL;
}

/** Google Play Billing (PLAY_*; billing-play.ts): on when its service account is set. */
export interface PlayConfig {
  /** PLAY_PACKAGE: the app's package name */
  packageName: string;
  /** PLAY_SERVICE_ACCOUNT(_FILE): the key of a service account with Play Console access */
  credentials: { client_email: string; private_key: string };
  /** PLAY_PRODUCTS: `month:<product>:<base plan>,year:<product>:<base plan>` */
  products: StoreProducts;
  /** Real-time developer notifications: who signs Pub/Sub's push (its OIDC token) */
  push: {
    /** PLAY_PUSH_AUDIENCE, default <APP_URL>/api/billing/google */
    audience: string;
    /** PLAY_PUSH_SERVICE_ACCOUNT: the push subscription's service account (its email) */
    serviceAccount: string;
  };
}

export interface BillingConfig {
  /** Where the web checkout goes: the placeholder, or Creem */
  provider: 'sandbox' | 'creem';
  creem?: CreemConfig;
  /** Purchases in the Play build (POST /billing/verify); with any checkout provider */
  play?: PlayConfig;
  /**
   * BILLING=skip: a checkout gives the plan at once, nothing is charged, and the browser goes to a
   * "Payment skipped" page instead of the provider's (a test server; never a live one).
   */
  skipPayment?: boolean;
  prices: BillingPrice[];
  /** The free trial of Ensydo Sync (trial.ts; T0GEFYhj, tkyAb8oM) */
  trial: TrialConfig;
}

/** TRIAL_DAYS, TRIAL_KEEP_DAYS, TRIAL_FILES_MB, TRIAL_DAILY_CAP */
export interface TrialConfig {
  /** How long a trial lasts (14); 0: no trials, a new account chooses a plan right away */
  days: number;
  /** How long the server copy stays after a trial that ended without a plan (7) */
  keepDays: number;
  /** Attachments the lists of an account on its trial may hold (250 MB) */
  filesBytes: number;
  /** New trials a day on the whole server; 0: no cap */
  dailyCap: number;
}

/** Where Support Ensydo goes unless SUPPORT_URL says otherwise (a placeholder page for now). */
export const DEFAULT_SUPPORT_URL = 'https://app.ensydo.com/support';

/** The certificate the official Android app (the repo's releases and Google Play) is signed with. */
export const RELEASE_CERT_SHA256 =
  '51:7E:9F:17:FA:89:55:5C:F0:1E:86:15:85:3F:4A:90:96:FA:A6:B1:ED:E4:7D:43:49:E9:94:3A:D5:5B:28:4C';

/** The earlier key the app was signed with: installs from before the change still use it. */
const OLD_RELEASE_CERT_SHA256 =
  '58:A7:B1:D8:96:65:4A:1C:66:7A:6C:CE:BA:3E:83:7C:08:68:3C:69:27:6E:0B:7D:95:F0:D8:1F:FD:2F:DA:8E';

/** Where the official Android app is released: the repo (packages/core/src/forge.ts) */
export const RELEASES_REPO = REPO;

/** The Android app's application ID */
export const ANDROID_PACKAGE = 'com.ensydo.app';

/** The host the official Android app verifies App Links for (AndroidManifest.xml). */
export const APP_LINK_HOST = 'app.ensydo.com';

/** The origin an Android app signed with this certificate has in WebAuthn's client data. */
export const apkOrigin = (fingerprint: string) =>
  `android:apk-key-hash:${Buffer.from(fingerprint.replace(/:/g, ''), 'hex').toString('base64url')}`;

export interface TelemetryConfig {
  /**
   * The full OTLP/HTTP URL per signal: OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT as it is, else
   * OTEL_EXPORTER_OTLP_ENDPOINT + /v1/<signal> (the OTel spec). A signal without either isn't sent.
   */
  endpoints: Partial<Record<'traces' | 'logs' | 'metrics', string>>;
  /** OTEL_EXPORTER_OTLP_HEADERS, e.g. the collector's token. */
  headers: Record<string, string>;
  serviceName: string;
  /** For users who haven't chosen (TELEMETRY_DEFAULT, off unless set): a public instance asks. */
  defaultOn: boolean;
}

export interface FilesConfig {
  /** The files on disk; with `s3`, only where uploads are written before they go to the bucket */
  dir: string;
  /** An S3-compatible bucket instead of the disk (FILES_S3_*): several instances share it */
  s3?: S3Config;
  /** Largest file, before encryption */
  maxFileBytes: number;
  /** What the files in one user's lists may add up to (encrypted; shared lists count for their owner) */
  quotaBytes: number;
  /**
   * With billing on: the quota of an account on its free trial alone (TRIAL_FILES_MB), when it's
   * below quotaBytes (trial.ts trialOnly)
   */
  trialQuotaBytes?: number;
  /** How many files one user's lists may hold (DEFAULT_LIMITS.files when unset) */
  maxFiles?: number;
  /** How many lists one user may own (DEFAULT_LIMITS.lists when unset): uploads make lists too */
  maxLists?: number;
}

export interface S3Config {
  /** FILES_S3_ENDPOINT, e.g. https://<account>.r2.cloudflarestorage.com (path-style requests) */
  endpoint: URL;
  bucket: string;
  /** FILES_S3_REGION; `auto` for R2 (the default) */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** FILES_S3_SESSION_TOKEN, for temporary (STS) credentials */
  sessionToken?: string;
}

export interface MailConfig {
  /** For nodemailer: an smtp(s):// URL (SMTP_URL), or the server's settings */
  transport:
    | string
    | {
        host: string;
        port: number;
        /** TLS from the start (port 465) */
        secure: boolean;
        /** STARTTLS is a must (not just used when offered) */
        requireTLS: boolean;
        /** Never STARTTLS */
        ignoreTLS: boolean;
        auth?: { user: string; pass: string };
      };
  /** The sender, e.g. `Ensydo <ensydo@example.com>` */
  from: string;
  /** Where replies go (SMTP_REPLY_TO), e.g. a support address; unset: to the sender */
  replyTo?: string;
}

/** Who may create an account: anyone who can sign in that way, or who an admin invited. */
export type Signup = 'open' | 'invite';

export class ConfigError extends Error {
  constructor(message: string) {
    super(withEnvNames(message));
  }
}

/**
 * DATA_KEY: required, 32 random bytes in base64 (`openssl rand -base64 32`). There's no mode
 * without one (no second code path that stores addresses in plain).
 */
export function dataKeyOf(env: Env): DataKey {
  const value = env.DATA_KEY?.trim();
  const how = `make one with \`${MAKE_DATA_KEY}\` and keep it in a password manager: without it nobody can sign in`;
  if (!value) throw new ConfigError(`DATA_KEY is not set: ${how}`);
  try {
    return parseDataKey(value);
  } catch (err) {
    if (err instanceof DataKeyError) throw new ConfigError(`DATA_KEY ${err.message}: ${how}`);
    throw err;
  }
}

/** Settings that work but probably aren't what was meant, for the startup log. */
export function configWarnings(config: Config, raw: Env = process.env): string[] {
  const warnings: string[] = [];
  const removed = removedSettings(raw);
  if (removed.length)
    warnings.push(
      `${removed.join(', ')}: ignored. Single sign-on was removed (2026-11-26); people sign in with email and password, and passkeys`,
    );
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(config.appUrl.hostname);
  if (!/^(mailto:|https:)/.test(config.vapidSubject) && !local)
    warnings.push(
      `APP_URL is ${config.appUrl.protocol}//, so push services refuse reminders (VAPID subject ${config.vapidSubject}); set VAPID_SUBJECT=mailto:you@example.com`,
    );
  if (config.billing?.skipPayment)
    warnings.push(
      'BILLING=skip: every checkout gives a plan without any payment; only for test servers',
    );
  else if (config.billing?.provider === 'sandbox' && !local)
    warnings.push(
      'BILLING=sandbox: anyone signed in can give themselves a plan on the placeholder checkout; only for test instances',
    );
  return warnings.map(withEnvNames);
}

/** SETUP_TOKEN: the format of an invitation's token, so it goes in the same join link. */
function setupTokenValue(value: string | undefined): string | undefined {
  const token = value?.trim();
  if (!token) return undefined;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new ConfigError(
      "SETUP_TOKEN must be 32 random bytes in base64url (43 characters): openssl rand -base64 32 | tr '+/' '-_' | tr -d '='",
    );
  return token;
}

/** `open` (the default) or `invite`, from a SIGNUP variable. */
function signupValue(name: string, value: string | undefined): Signup {
  const v = value?.trim().toLowerCase();
  if (!v || v === 'open') return 'open';
  if (v === 'invite') return 'invite';
  throw new ConfigError(`${name} must be open or invite: ${value}`);
}

function discoveryValue(name: string, value: string | undefined): 'auto' | 'on' | 'off' {
  const v = value?.trim().toLowerCase();
  if (!v || v === 'auto') return 'auto';
  if (v === 'on' || v === 'off') return v;
  throw new ConfigError(`${name} must be auto, on or off: ${value}`);
}

/**
 * PROFILE=hosted (Ensydo's own servers): every HOSTED_REQUIRED setting must be set, and
 * USER_DISCOVERY to `on` or `off`, not `auto` (which follows other settings).
 */
function hostedProfile(env: Env) {
  const profile = env.PROFILE?.trim().toLowerCase();
  if (!profile) return;
  if (profile !== 'hosted')
    throw new ConfigError(`PROFILE must be hosted or unset: ${env.PROFILE}`);
  const unset = HOSTED_REQUIRED.filter((name) => !env[name]?.trim());
  if (unset.length)
    throw new ConfigError(
      `PROFILE=hosted: ${unset.join(', ')} must be set; their defaults are for self-hosters`,
    );
  if (env.USER_DISCOVERY!.trim().toLowerCase() === 'auto')
    throw new ConfigError('PROFILE=hosted: USER_DISCOVERY must be on or off, not auto');
}

function envFlag(env: Record<string, string | undefined>, name: string, fallback: boolean) {
  const value = env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new ConfigError(`${name} must be true or false: ${env[name]}`);
}

/** DATABASE_CA, when set: one or more PEM certificates. */
export function databaseCaOf(env: Env): string | undefined {
  const ca = env.DATABASE_CA?.trim();
  if (!ca) return undefined;
  if (
    !/^-----BEGIN CERTIFICATE-----\n[\s\S]+\n-----END CERTIFICATE-----$/.test(ca.replace(/\r/g, ''))
  )
    throw new ConfigError('DATABASE_CA must be a PEM certificate (-----BEGIN CERTIFICATE----- …)');
  return ca;
}

export function loadConfig(raw: Env = process.env): Config {
  const { env } = appEnv(raw);
  hostedProfile(env);
  const missing = ['DATABASE_URL', 'APP_URL'].filter((k) => !env[k]);
  if (missing.length) {
    throw new ConfigError(`Missing required environment variables: ${missing.join(', ')}`);
  }
  const url = (name: string) => {
    try {
      return new URL(env[name]!);
    } catch {
      throw new ConfigError(`${name} is not a valid URL: ${env[name]}`);
    }
  };
  const flag = (name: string, fallback: boolean) => envFlag(env, name, fallback);
  // Not even parsed when telemetry is off: OTEL_SDK_DISABLED gets a server with a bad URL started.
  const otlpEndpoints = flag('OTEL_SDK_DISABLED', false) ? {} : otlpEndpointsOf(env, url);
  const mail = mailConfig(env);
  const emailsVerified = flag('EMAILS_VERIFIED', true);
  if (!emailsVerified && !mail)
    throw new ConfigError(
      'EMAILS_VERIFIED=false proves addresses with a code by email: it needs SMTP (SMTP_HOST or SMTP_URL)',
    );
  const userDiscovery = discoveryValue('USER_DISCOVERY', env.USER_DISCOVERY);
  if (userDiscovery === 'off' && !mail)
    throw new ConfigError(
      'USER_DISCOVERY=off asks people to accept invitations by email: it needs SMTP (SMTP_HOST or SMTP_URL)',
    );
  const authMailsPerHour = env.AUTH_MAILS_PER_HOUR?.trim()
    ? Number(env.AUTH_MAILS_PER_HOUR)
    : undefined;
  if (
    authMailsPerHour !== undefined &&
    !(Number.isInteger(authMailsPerHour) && authMailsPerHour > 0)
  )
    throw new ConfigError(
      `AUTH_MAILS_PER_HOUR must be a whole number above 0: ${env.AUTH_MAILS_PER_HOUR}`,
    );
  const dataKey = dataKeyOf(env);
  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port <= 0 || port > 65535)
    throw new ConfigError(`PORT is invalid: ${env.PORT}`);
  const appUrl = url('APP_URL');
  const vapidSubject = env.VAPID_SUBJECT?.trim() || appUrl.origin;
  if (!/^(mailto:|https:)/.test(vapidSubject) && env.VAPID_SUBJECT?.trim())
    throw new ConfigError(`VAPID_SUBJECT must be a mailto: or https: URL: ${env.VAPID_SUBJECT}`);
  return withTrialQuota({
    databaseUrl: env.DATABASE_URL!,
    databaseCa: databaseCaOf(env),
    appUrl,
    vapidSubject,
    passwordSignup: signupValue('PASSWORD_SIGNUP', env.PASSWORD_SIGNUP),
    setupToken: setupTokenValue(env.SETUP_TOKEN),
    host: env.HOST ?? '0.0.0.0',
    port,
    staticDir: env.STATIC_DIR || undefined,
    mail,
    emailsVerified,
    userDiscovery,
    ...(authMailsPerHour ? { authMailsPerHour } : {}),
    files: env.FILES_DIR ? filesConfig(env) : undefined,
    telemetry: Object.keys(otlpEndpoints).length
      ? {
          endpoints: otlpEndpoints,
          headers: otlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS),
          serviceName: env.OTEL_SERVICE_NAME?.trim() || 'ensydo',
          defaultOn: flag('TELEMETRY_DEFAULT', false),
        }
      : undefined,
    usageStats: flag('USAGE_STATS', false),
    calendarAllowHosts: (env.CALENDAR_ALLOW_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    fcm: fcmConfig(env),
    androidCertFingerprints: (
      env.ANDROID_CERT_SHA256 ?? `${RELEASE_CERT_SHA256},${OLD_RELEASE_CERT_SHA256}`
    )
      .split(',')
      .map((f) => f.trim().toUpperCase())
      .filter(Boolean),
    appLinkLogin: flag('ANDROID_APP_LINK_LOGIN', appUrl.host === APP_LINK_HOST),
    androidPlay: flag('ANDROID_PLAY', appUrl.host === APP_LINK_HOST),
    androidReleases: releasesConfig(env),
    dataKey,
    ...proxyConfig(env, flag('PROXY_ONLY', false)),
    migrateOnStart: flag('MIGRATE_ON_START', true),
    feedback: flag('FEEDBACK', appUrl.host === APP_LINK_HOST),
    models: modelsConfig(env),
    downloads: downloadsConfig(env),
    operator: {
      ...(env.OPERATOR_NAME?.trim() ? { name: env.OPERATOR_NAME.trim() } : {}),
      ...(env.OPERATOR_EMAIL?.trim() ? { email: env.OPERATOR_EMAIL.trim() } : {}),
    },
    passkeyOrigins: (env.PASSKEY_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    ...billingConfig(env, appUrl),
  });
}

function modelsConfig(env: Env): Config['models'] {
  const url = env.MODEL_URL?.trim();
  if (url && !(URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)))
    throw new ConfigError(`MODEL_URL is not an http(s) URL: ${url}`);
  const dir = env.MODEL_DIR?.trim();
  return { ...(url ? { url } : {}), ...(dir ? { dir } : {}) };
}

/**
 * DOWNLOADS_S3_BUCKET, with DOWNLOADS_S3_ENDPOINT, _REGION, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY
 * and _SESSION_TOKEN each taken from its FILES_S3_* namesake when unset: the attachments' key
 * can sign the downloads' links too when both buckets are in one project.
 */
function downloadsConfig(env: Env): S3Config | undefined {
  const bucket = env.DOWNLOADS_S3_BUCKET?.trim();
  if (!bucket) return undefined;
  const pick = (n: string) =>
    env[`DOWNLOADS_S3_${n}`]?.trim() || env[`FILES_S3_${n}`]?.trim() || undefined;
  const names = ['ENDPOINT', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'] as const;
  const missing = names.filter((n) => !pick(n)).map((n) => `DOWNLOADS_S3_${n}`);
  if (missing.length)
    throw new ConfigError(`Missing for the downloads bucket: ${missing.join(', ')}`);
  const endpoint = pick('ENDPOINT')!;
  if (!(URL.canParse(endpoint) && /^https?:$/.test(new URL(endpoint).protocol)))
    throw new ConfigError(`DOWNLOADS_S3_ENDPOINT is not an http(s) URL: ${endpoint}`);
  return {
    endpoint: new URL(endpoint),
    bucket,
    region: pick('REGION') ?? 'auto',
    accessKeyId: pick('ACCESS_KEY_ID')!,
    secretAccessKey: pick('SECRET_ACCESS_KEY')!,
    sessionToken: pick('SESSION_TOKEN'),
  };
}

/** The trial's attachments quota goes with the files' settings, where uploads check it. */
function withTrialQuota(config: Config): Config {
  if (!config.files || !config.billing) return config;
  return {
    ...config,
    files: { ...config.files, trialQuotaBytes: config.billing.trial.filesBytes },
  };
}

function billingConfig(env: Env, appUrl: URL): Pick<Config, 'billing' | 'donate'> {
  const mode = (env.BILLING ?? 'off').trim().toLowerCase();
  if (mode !== 'off' && mode !== 'sandbox' && mode !== 'skip' && mode !== 'creem')
    throw new ConfigError(`BILLING must be off, sandbox, skip or creem: ${env.BILLING}`);
  // Plans for nothing: never on the official server, whatever its config says.
  if (mode === 'skip' && appUrl.host === APP_LINK_HOST)
    throw new ConfigError(`BILLING=skip gives plans without payment: never on ${APP_LINK_HOST}`);
  const donateOn = envFlag(env, 'SUPPORT', true);
  const donateUrl = env.SUPPORT_URL?.trim() || DEFAULT_SUPPORT_URL;
  if (!URL.canParse(donateUrl)) throw new ConfigError(`SUPPORT_URL is not a URL: ${donateUrl}`);
  if (mode === 'off')
    return { billing: undefined, donate: donateOn ? { url: donateUrl } : undefined };
  const prices = billingPrices(env.BILLING_PRICES ?? 'month:4:EUR,year:40:EUR');
  const creem = mode === 'creem' ? creemConfig(env) : undefined;
  const play = playConfig(env, appUrl);
  for (const p of prices) {
    if (creem && !creem.products[p.id])
      throw new ConfigError(`CREEM_PRODUCTS has no product for the price ${p.id}`);
    if (play && !play.play.products[p.id])
      throw new ConfigError(`PLAY_PRODUCTS has no product for the price ${p.id}`);
  }
  return {
    billing: {
      provider: mode === 'creem' ? 'creem' : 'sandbox',
      ...(creem ? { creem } : {}),
      ...(play ?? {}),
      skipPayment: mode === 'skip',
      prices,
      trial: trialConfig(env),
    },
    donate: undefined,
  };
}

function creemConfig(env: Env): CreemConfig {
  const apiKey = env.CREEM_API_KEY?.trim();
  const webhookSecret = env.CREEM_WEBHOOK_SECRET?.trim();
  if (!apiKey || !webhookSecret)
    throw new ConfigError('BILLING=creem needs CREEM_API_KEY and CREEM_WEBHOOK_SECRET');
  const products: Record<string, string> = {};
  for (const [price, product] of storeList(env, 'CREEM_PRODUCTS', 2)) products[price!] = product!;
  return {
    apiKey,
    webhookSecret,
    products,
    apiBase: new URL(
      apiKey.startsWith('creem_test_') ? 'https://test-api.creem.io' : 'https://api.creem.io',
    ),
  };
}

/** `month:a[:b],year:…` as [price, a, b] */
function storeList(env: Env, name: string, parts: 2 | 3): string[][] {
  const raw = env[name]?.trim();
  if (!raw) throw new ConfigError(`${name} is needed: month:…,year:…`);
  const shape = parts === 2 ? 'month|year:<product>' : 'month|year:<product>:<base plan>';
  const out = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const fields = p.split(':').map((x) => x.trim());
      if (
        fields.length !== parts ||
        fields.some((f) => !f) ||
        !['month', 'year'].includes(fields[0]!)
      )
        throw new ConfigError(`${name}: "${p}" isn't ${shape}`);
      return fields;
    });
  if (new Set(out.map((f) => f[0])).size !== out.length)
    throw new ConfigError(`${name} names a price twice`);
  return out;
}

function playConfig(env: Env, appUrl: URL): { play: PlayConfig } | undefined {
  const key = serviceAccountKey(env, 'PLAY_SERVICE_ACCOUNT');
  if (!key) return undefined;
  const packageName = env.PLAY_PACKAGE?.trim();
  const serviceAccount = env.PLAY_PUSH_SERVICE_ACCOUNT?.trim();
  if (!packageName || !serviceAccount)
    throw new ConfigError(
      'PLAY_SERVICE_ACCOUNT needs PLAY_PACKAGE, PLAY_PRODUCTS and PLAY_PUSH_SERVICE_ACCOUNT',
    );
  const products: StoreProducts = {};
  for (const [price, product, plan] of storeList(env, 'PLAY_PRODUCTS', 3))
    products[price as BillingPrice['id']] = { product: product!, plan: plan! };
  return {
    play: {
      packageName,
      credentials: { client_email: key.client_email, private_key: key.private_key },
      products,
      push: {
        audience: env.PLAY_PUSH_AUDIENCE?.trim() || new URL('/api/billing/google', appUrl).href,
        serviceAccount,
      },
    },
  };
}

function trialConfig(env: Env): TrialConfig {
  const whole = (name: string, fallback: number) => {
    const raw = env[name]?.trim();
    const value = raw ? Number(raw) : fallback;
    if (!Number.isInteger(value) || value < 0)
      throw new ConfigError(`${name} must be a whole number, 0 or more: ${env[name]}`);
    return value;
  };
  return {
    days: whole('TRIAL_DAYS', 14),
    keepDays: whole('TRIAL_KEEP_DAYS', 7),
    filesBytes: whole('TRIAL_FILES_MB', 250) * 1024 * 1024,
    dailyCap: whole('TRIAL_DAILY_CAP', 0),
  };
}

function billingPrices(raw: string): BillingPrice[] {
  const prices = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [id, amount, currency] = p.split(':').map((x) => x.trim());
      if ((id !== 'month' && id !== 'year') || !amount || !/^\d+(\.\d{1,2})?$/.test(amount))
        throw new ConfigError(`BILLING_PRICES: "${p}" isn't month|year:<amount>:<currency>`);
      if (!currency || !/^[A-Z]{3}$/.test(currency))
        throw new ConfigError(`BILLING_PRICES: "${p}" needs a currency like EUR`);
      return { id, amount: Number(amount), currency } as BillingPrice;
    });
  if (!prices.length) throw new ConfigError('BILLING_PRICES is empty');
  return prices;
}

function releasesConfig(env: Env): ReleasesConfig | undefined {
  const value = env.ANDROID_RELEASES?.trim() || RELEASES_REPO;
  if (value.toLowerCase() === 'off') return undefined;
  let repo: URL;
  try {
    repo = new URL(value);
  } catch {
    throw new ConfigError(`ANDROID_RELEASES is not a valid URL: ${value}`);
  }
  // Only GitHub's release API is read (releases.ts).
  if (
    repo.protocol !== 'https:' ||
    !isGithub(repo) ||
    repo.pathname
      .replace(/\.git\/?$/, '')
      .split('/')
      .filter(Boolean).length !== 2
  )
    throw new ConfigError(
      `ANDROID_RELEASES must be a GitHub repo's web URL (https://github.com/owner/repo) or off: ${value}`,
    );
  const token = env.ANDROID_RELEASES_TOKEN?.trim();
  return token ? { repo, token } : { repo };
}

function proxyConfig(env: Env, proxyOnly: boolean): Pick<Config, 'trustedProxies' | 'proxyOnly'> {
  const value = env.TRUSTED_PROXIES?.trim();
  if (!value) {
    if (proxyOnly) throw new ConfigError('PROXY_ONLY needs TRUSTED_PROXIES (the reverse proxy)');
    return {};
  }
  try {
    return { trustedProxies: parseNetworks(value), proxyOnly };
  } catch (err) {
    throw new ConfigError(`TRUSTED_PROXIES: ${(err as Error).message}`);
  }
}

function fcmConfig(env: Record<string, string | undefined>): FcmConfig | undefined {
  const key = serviceAccountKey(env, 'FCM_SERVICE_ACCOUNT');
  if (!key) return undefined;
  const { project_id, client_email, private_key } = key;
  return { projectId: project_id, credentials: { client_email, private_key } };
}

/** A Google service account key: the JSON in `name`, or in the file at `<name>_FILE`. */
function serviceAccountKey(
  env: Record<string, string | undefined>,
  name: 'FCM_SERVICE_ACCOUNT' | 'PLAY_SERVICE_ACCOUNT',
): { project_id: string; client_email: string; private_key: string } | undefined {
  const file = env[`${name}_FILE`]?.trim();
  let json = env[name]?.trim();
  if (!json && file) {
    try {
      json = readFileSync(file, 'utf8');
    } catch {
      throw new ConfigError(`${name}_FILE can't be read: ${file}`);
    }
  }
  if (!json) return undefined;
  let key: { project_id?: unknown; client_email?: unknown; private_key?: unknown };
  try {
    key = JSON.parse(json) as typeof key;
  } catch {
    throw new ConfigError(`${name} is not JSON (the service account key)`);
  }
  const { project_id, client_email, private_key } = key;
  if (
    typeof project_id !== 'string' ||
    typeof client_email !== 'string' ||
    typeof private_key !== 'string'
  )
    throw new ConfigError(
      `${name} needs project_id, client_email and private_key (a service account key)`,
    );
  return { project_id, client_email, private_key };
}

/**
 * Where each signal goes (the OTel spec): OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT is the full URL,
 * used as it is (some backends have a host per signal); else OTEL_EXPORTER_OTLP_ENDPOINT is a base
 * that gets /v1/<signal>. Blank values count as unset.
 */
function otlpEndpointsOf(
  env: Record<string, string | undefined>,
  url: (name: string) => URL,
): TelemetryConfig['endpoints'] {
  const set = (name: string) => !!env[name]?.trim();
  const base = set('OTEL_EXPORTER_OTLP_ENDPOINT')
    ? url('OTEL_EXPORTER_OTLP_ENDPOINT').href.replace(/\/+$/, '')
    : undefined;
  const endpoints: TelemetryConfig['endpoints'] = {};
  for (const signal of ['traces', 'logs', 'metrics'] as const) {
    const name = `OTEL_EXPORTER_OTLP_${signal.toUpperCase()}_ENDPOINT`;
    if (set(name)) endpoints[signal] = url(name).href;
    else if (base) endpoints[signal] = `${base}/v1/${signal}`;
  }
  return endpoints;
}

/** OTEL_EXPORTER_OTLP_HEADERS: `key=value,key2=value2`, values URL-encoded (the OTel spec). */
function otlpHeaders(value: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const pair of value?.split(',') ?? []) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    headers[pair.slice(0, i).trim()] = decodeURIComponent(pair.slice(i + 1).trim());
  }
  return headers;
}

/** Just the attachments' settings, for the admin CLI (which needs no APP_URL). */
export function loadFilesConfig(raw: Env = process.env): FilesConfig | undefined {
  const { env } = appEnv(raw);
  return env.FILES_DIR ? filesConfig(env) : undefined;
}

function filesConfig(env: Record<string, string | undefined>): FilesConfig {
  const mb = (name: string, fallback: number) => {
    const value = Number(env[name] ?? fallback);
    if (!(value > 0)) throw new ConfigError(`${name} must be a positive number: ${env[name]}`);
    return Math.floor(value * 1024 * 1024);
  };
  return {
    dir: env.FILES_DIR!,
    s3: s3Config(env),
    maxFileBytes: mb('MAX_FILE_MB', 25),
    quotaBytes: mb('QUOTA_MB', 1024),
  };
}

/** FILES_S3_ENDPOINT, _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY (all or none), _REGION, _SESSION_TOKEN. */
function s3Config(env: Record<string, string | undefined>): S3Config | undefined {
  const names = ['ENDPOINT', 'BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'] as const;
  const values = names.map((n) => env[`FILES_S3_${n}`]?.trim() || undefined);
  if (values.every((v) => v === undefined)) return undefined;
  const missing = names.filter((_, i) => values[i] === undefined).map((n) => `FILES_S3_${n}`);
  if (missing.length) throw new ConfigError(`Missing for S3 attachments: ${missing.join(', ')}`);
  const [endpoint, bucket, accessKeyId, secretAccessKey] = values as string[];
  let url: URL;
  try {
    url = new URL(endpoint!);
  } catch {
    throw new ConfigError(`FILES_S3_ENDPOINT is not a valid URL: ${endpoint}`);
  }
  return {
    endpoint: url,
    bucket: bucket!,
    region: env.FILES_S3_REGION?.trim() || 'auto',
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    sessionToken: env.FILES_S3_SESSION_TOKEN?.trim() || undefined,
  };
}

const SECURITY = { starttls: 587, tls: 465, off: 25 } as const;

/**
 * Email: SMTP_HOST with SMTP_PORT, SMTP_SECURITY (starttls, the default; tls; off),
 * SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM and SMTP_FROM_NAME, like Vaultwarden and others; or
 * SMTP_URL (a nodemailer connection URL) instead of the host, port and login. SMTP_REPLY_TO, if
 * set, is where replies go.
 */
function mailConfig(env: Record<string, string | undefined>): MailConfig | undefined {
  const host = env.SMTP_HOST?.trim();
  const sender = () => {
    const address = env.SMTP_FROM?.trim();
    if (!address)
      throw new ConfigError(`SMTP_FROM is required with ${host ? 'SMTP_HOST' : 'SMTP_URL'}`);
    const name = env.SMTP_FROM_NAME?.trim() || 'Ensydo';
    return `"${name.replace(/["\\]/g, '')}" <${address}>`;
  };
  const replyTo = () => {
    const address = env.SMTP_REPLY_TO?.trim();
    if (!address) return {};
    if (!/^[^\s@<>",]+@[^\s@<>",]+$/.test(address))
      throw new ConfigError(`SMTP_REPLY_TO is not one email address: ${address}`);
    return { replyTo: address };
  };
  if (!host) {
    if (!env.SMTP_URL) return undefined;
    return { transport: env.SMTP_URL, from: sender(), ...replyTo() };
  }
  const security = (env.SMTP_SECURITY?.trim().toLowerCase() || 'starttls') as keyof typeof SECURITY;
  if (!(security in SECURITY))
    throw new ConfigError(`SMTP_SECURITY must be starttls, tls or off: ${env.SMTP_SECURITY}`);
  const port = Number(env.SMTP_PORT?.trim() || SECURITY[security]);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new ConfigError(`SMTP_PORT is not a valid port: ${env.SMTP_PORT}`);
  const from = sender();
  const user = env.SMTP_USERNAME?.trim();
  if (!user && env.SMTP_PASSWORD) throw new ConfigError('SMTP_PASSWORD needs SMTP_USERNAME');
  return {
    transport: {
      host,
      port,
      secure: security === 'tls',
      requireTLS: security === 'starttls',
      ignoreTLS: security === 'off',
      ...(user ? { auth: { user, pass: env.SMTP_PASSWORD ?? '' } } : {}),
    },
    from,
    ...replyTo(),
  };
}

/**
 * Whether addresses are proven with a code (EMAILS_VERIFIED=false; a server without email
 * can't, so its addresses count as confirmed, as they do with EMAILS_VERIFIED=true).
 */
export const provesEmails = (config: Pick<Config, 'emailsVerified'>, mail: unknown) =>
  !config.emailsVerified && !!mail;

/**
 * Whether sharing finds people by email (USER_DISCOVERY; yHxA385P). `auto`: on unless the server
 * proves emails, which is what a server strangers can reach does; self-hosted ones keep finding
 * people as before.
 */
export const discoveryOn = (
  config: Pick<Config, 'emailsVerified' | 'userDiscovery'>,
  mail: unknown,
): boolean =>
  config.userDiscovery === 'on' || (config.userDiscovery !== 'off' && !provesEmails(config, mail));
