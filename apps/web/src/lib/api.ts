import type { CalendarFetch } from '@ensydo/kernel/calendar-fetch';
import type {
  AccountInfo,
  AuthMethods,
  CreatedInvitation,
  DeletedAccountInfo,
  InvitationInfo,
  InvitationPreview,
  JoinRequestInfo,
  PendingInviteResult,
  InstanceInfo,
  PlanInfo,
  VerifyPurchase,
  VerifyPurchaseResponse,
  KeyBlob,
  Me,
  ResetCheck,
  MembersResponse,
  UserInfo,
  PushSubscriptionJson,
  ScheduledReminder,
  SessionInfo,
  TrialStart,
  TrialStartResponse,
  TwoStepInfo,
  TwoStepSetup,
} from '@ensydo/kernel';
import {
  accountApi,
  agentKeysApi,
  agentsApi,
  groupsApi,
  apiKeysApi,
  ApiError,
  call,
  createClient,
  loginParams as askLoginParams,
  NetworkError,
  ReauthRequiredError,
  sharingApi,
  UnauthorizedError,
  viewLinksApi,
} from '@ensydo/client';
import {
  PARAMS_BEFORE,
  sameKdf,
  SYNC_PROTOCOL,
  wrapWithLoginKey,
  type LoginKeys,
  type LoginParams,
} from '@ensydo/kernel';
import { getLocale } from './i18n';
import { loginKeysInWorker, newLoginKeysInWorker } from './kdf';
import { apiFetch, isBundled, token } from './native/platform';

export { ApiError, NetworkError, ReauthRequiredError, UnauthorizedError };

const TIMEOUT_MS = 15_000;

/**
 * Requests sent before the app asked, by path; each is used once. On the web app.html sends them
 * while the app's code loads; in the Android app `askEarly` does, while the native parts start.
 */
const early =
  (globalThis as { __ensydoEarly?: Record<string, Promise<Response>> }).__ensydoEarly ?? {};
/** Later, the answers would be out of date: ask again. */
const EARLY_FOR_MS = 10_000;
/** The token the Android app's early requests went with: another one (a new login) asks again. */
let earlyToken: string | null = null;

function earlyAnswer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> | undefined {
  if ((init?.method ?? 'GET') !== 'GET' || performance.now() > EARLY_FOR_MS) return;
  if (isBundled && (!earlyToken || earlyToken !== token())) return;
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const { pathname, search } = new URL(url, location.href);
  const path = pathname + search;
  const res = early[path];
  delete early[path];
  return res;
}

/**
 * GET /api/me goes with the app's language, which the server keeps for the user's emails
 * (invitations, security notices): getMe's query, and the same in the early requests (app.html
 * works it out the same way; if it ever differs, the early answer just isn't used).
 */
const mePath = () => `/api/me?locale=${getLocale()}`;

/**
 * The Android app: asks who is logged in and for the session's key at once, as app.html does on
 * the web, so the answers are there when the app's start asks (the token must be loaded).
 */
export function askEarly() {
  const t = token();
  if (!isBundled || !t || performance.now() > EARLY_FOR_MS) return;
  earlyToken = t;
  for (const path of [mePath(), '/api/session/key']) {
    const res = apiFetch(path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    res.catch(() => {}); // the start's own request reports it
    early[path] = res;
  }
}

/** A request that never answers counts as offline, instead of leaving the app waiting. */
const client = createClient(
  '/',
  (input, init) =>
    earlyAnswer(input, init) ??
    apiFetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
);

/** The calls of core's account flows (keys, session key, identity, shares). */
export const account = accountApi(client);

/** The calls of core's sharing flows (members, keys for lists inside shared ones). */
export const sharing = sharingApi(client);

/** The calls of core's read-only link flows (the share dialog, the housekeeping after a sync). */
export const viewLinks = viewLinksApi(client);

/** The calls of core's group flows (Settings › Groups, sharing with a group; gpdH6hma). */
export const groups = groupsApi(client);

/** The calls of core's agent flows (Settings → External access). */
export const agents = agentsApi(client);

/** The calls of core's API key flows (Settings → External access). */
export const apiKeys = apiKeysApi(client);

/** The calls of core's agent key flows (Settings → External access, an agent's keys). */
export const agentKeys = agentKeysApi(client);

let missing = false;
/** Whether the last getMe found no Ensydo server here (404: the web build on a static host) */
export const serverMissing = () => missing;

/** The logged-in user, or null without a session. */
export async function getMe(): Promise<Me | null> {
  try {
    const res = await call(client.api.me.$get({ query: { locale: getLocale() } }));
    missing = res.status === 404;
    // No account server here (a static host's /api answers 404): nobody is logged in. (Its error body
    // read as the user started the passphrase setup, fqSwRzrC.)
    if (res.status === 404) return null;
    // The route's query check can't fail (an optional string), so its 400 never comes.
    return (await res.json()) as Me;
  } catch (err) {
    if (err instanceof UnauthorizedError) return null;
    throw err;
  }
}

/** Reminder emails on or off; the server writes them in `locale`. Throws if it can't. */
export async function setReminderEmails(on: boolean, locale: 'en' | 'de'): Promise<void> {
  const res = await call(client.api.me['reminder-emails'].$put({ json: { on, locale } }));
  if (!res.ok) throw new Error(`reminder emails: ${res.status}`);
}

/** Telemetry about this user on or off. Throws if it can't. */
export async function setTelemetry(on: boolean): Promise<void> {
  const res = await call(client.api.me.telemetry.$put({ json: { on } }));
  if (!res.ok) throw new Error(`telemetry: ${res.status}`);
}

/** This user's profile space (made on first use). */
export async function profileSpace(): Promise<string> {
  const res = await call(client.api.profile.space.$post());
  if (!res.ok) throw new Error(`profile space: ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

// Sharing lists (the server's src/sharing.ts).

/** Another user of this instance by email, or null if there's none (who can receive lists). */
/** The server refused for one of its limits (429): too many of these for now. */
export class LimitError extends Error {
  constructor(what: string) {
    super(`${what}: too many`);
    this.name = 'LimitError';
  }
}

export async function findUser(email: string): Promise<UserInfo | null> {
  const res = await call(client.api.users.$get({ query: { email } }));
  if (res.status === 404 || res.status === 400) return null;
  if (res.status === 429) throw new LimitError('find user');
  if (!res.ok) throw new Error(`find user: ${res.status}`);
  return (await res.json()) as UserInfo;
}

export async function getMembers(spaceId: string): Promise<MembersResponse> {
  const res = await call(client.api.spaces[':id'].members.$get({ param: { id: spaceId } }));
  if (!res.ok) throw new Error(`members: ${res.status}`);
  return (await res.json()) as MembersResponse;
}

/**
 * Invites an address nobody with a confirmed email uses here yet (a pending share): the server
 * emails them a sign-up link (`email`) or asks its admins (`admin`). Null when the server can't
 * (open sign-up without SMTP).
 */
export async function invitePending(
  spaceId: string,
  email: string,
): Promise<PendingInviteResult | null> {
  const res = await call(
    client.api.spaces[':id'].pending.$post({
      param: { id: spaceId },
      json: { email, locale: getLocale() === 'de' ? 'de' : 'en' },
    }),
  );
  const status: number = res.status;
  if (status === 429) throw new LimitError('invite');
  if (status === 409) {
    const { error } = (await res.json()) as { error: string };
    if (error === 'no_mail') return null;
    throw new AlreadyMemberError();
  }
  if (status === 403 && (await isUnconfirmed(res))) throw new EmailUnconfirmedError();
  if (!res.ok) throw new Error(`pending invite: ${status}`);
  return (await res.json()) as PendingInviteResult;
}

/** The address is in the list already. */
export class AlreadyMemberError extends Error {
  constructor() {
    super('already a member');
    this.name = 'AlreadyMemberError';
  }
}

/** The server refuses invitations until this account's email is confirmed. */
export class EmailUnconfirmedError extends Error {
  constructor() {
    super('email unconfirmed');
    this.name = 'EmailUnconfirmedError';
  }
}

const isUnconfirmed = async (res: Response) =>
  ((await res.json().catch(() => null)) as { error?: string } | null)?.error ===
  'email_unconfirmed';

/** Withdraws a pending share (gone already counts as done). */
export async function withdrawPending(spaceId: string, id: string): Promise<void> {
  const res: Response = await call(
    client.api.spaces[':id'].pending[':pending'].$delete({ param: { id: spaceId, pending: id } }),
  );
  if (!res.ok && res.status !== 404) throw new Error(`withdraw pending: ${res.status}`);
}

/** Passes a list key (sealed for the recipient) to another user. */
export async function shareKey(
  spaceId: string,
  req: { to: string; kind: 'invite' | 'key' | 'profile'; sealed: string },
): Promise<void> {
  const res = await call(
    client.api.spaces[':id'].shares.$post({ param: { id: spaceId }, json: req }),
  );
  const status: number = res.status;
  if (status === 429) throw new LimitError('share');
  if (status === 403 && (await isUnconfirmed(res))) throw new EmailUnconfirmedError();
  if (!res.ok) throw new Error(`share: ${status}`);
}

/** Removes a member, withdraws an invitation, or (for yourself) leaves the list. */
export async function removeMember(spaceId: string, userId: string): Promise<void> {
  const res = await call(
    client.api.spaces[':id'].members[':user'].$delete({ param: { id: spaceId, user: userId } }),
  );
  if (!res.ok) throw new Error(`remove member: ${res.status}`);
}

export async function listSessions(): Promise<SessionInfo[]> {
  return (await call(client.api.sessions.$get())).json();
}

export async function revokeSession(id: string): Promise<void> {
  await call(client.api.sessions[':id'].$delete({ param: { id } }));
}

/** Logs out every other device (not API keys); how many were signed in. */
export async function logoutOtherSessions(): Promise<number> {
  const res = await call(client.api.sessions.$delete());
  if (!res.ok) throw new Error(`log out others: ${res.status}`);
  return (await res.json()).ended;
}

/** Settings › Two-step sign-in (nLGOWYoo) */
export async function getTwoStep(): Promise<TwoStepInfo> {
  const res = await call(client.api['two-step'].$get());
  if (!res.ok) throw new Error(`two-step: ${res.status}`);
  return res.json();
}

/** A new authenticator secret to scan; throws ReauthRequiredError without a fresh sign-in. */
export async function startTwoStep(): Promise<TwoStepSetup> {
  const res = await call(client.api['two-step'].setup.$post());
  if (!res.ok) throw new Error(`two-step setup: ${res.status}`);
  return (await res.json()) as TwoStepSetup;
}

/** The first code from the app: turns two-step on; the backup codes, or why not. */
export async function confirmTwoStep(
  code: string,
): Promise<{ codes: string[] } | 'wrong_code' | 'too_many_attempts'> {
  const res = await call(client.api['two-step'].confirm.$post({ json: { code } }));
  const status: number = res.status;
  if (status === 429) return 'too_many_attempts';
  if (status === 400) return 'wrong_code';
  if (!res.ok) throw new Error(`two-step confirm: ${status}`);
  return (await res.json()) as { codes: string[] };
}

export async function newBackupCodes(): Promise<string[]> {
  const res = await call(client.api['two-step']['backup-codes'].$post());
  if (!res.ok) throw new Error(`backup codes: ${res.status}`);
  return ((await res.json()) as { codes: string[] }).codes;
}

export async function turnOffTwoStep(): Promise<void> {
  const res = await call(client.api['two-step'].$delete());
  if (!res.ok) throw new Error(`two-step off: ${res.status}`);
}

/**
 * The login's second step: the code for the challenge passwordLogin got. `expired`: start with
 * the password again.
 */
export async function twoStepLogin(
  challenge: string,
  code: string,
): Promise<
  | { token?: string; backupLeft?: number }
  | 'wrong_code'
  | 'expired'
  | 'too_many_attempts'
  | 'unreachable'
> {
  try {
    const res = await call(
      client.api.auth['two-step'].$post({
        json: { challenge, code, ...(isBundled ? { app: true } : {}) },
      }),
    );
    const status: number = res.status;
    if (status === 429) return 'too_many_attempts';
    if (status === 400) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return body.error === 'expired' ? 'expired' : 'wrong_code';
    }
    if (!res.ok) throw new Error(`two-step login: ${status}`);
    return (await res.json()) as { token?: string; backupLeft?: number };
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** Throws ReauthRequiredError unless the session proved its user recently enough. */
export async function checkRecentAuth(): Promise<void> {
  await call(client.api.session.recent.$get());
}

export async function logout(): Promise<void> {
  await call(client.api.auth.logout.$post());
}

export async function getPushKey(): Promise<string> {
  const res = await call(client.api.push.key.$get());
  return (await res.json()).key;
}

/** Whether this session has a Web Push subscription on the server. */
export async function hasPushSubscription(): Promise<boolean> {
  return (await (await call(client.api.push.subscription.$get())).json()).subscribed;
}

export async function putPushSubscription(sub: PushSubscriptionJson): Promise<void> {
  const res = await call(client.api.push.subscription.$put({ json: sub }));
  if (!res.ok) throw new Error(`Saving the push subscription failed: HTTP ${res.status}`);
}

export async function deletePushSubscription(): Promise<void> {
  await call(client.api.push.subscription.$delete());
}

/** `events`: external calendars' event reminders, their own slot (left out, they stay; Rv6Ratd8) */
export async function putReminders(
  reminders: ScheduledReminder[],
  events?: ScheduledReminder[],
): Promise<void> {
  const res = await call(
    client.api.reminders.$put({
      json: { reminders, protocol: SYNC_PROTOCOL, ...(events ? { events } : {}) },
    }),
  );
  if (!res.ok) throw new Error(`Saving reminders failed: HTTP ${res.status}`);
}

/** Why a password login, sign-up or change didn't work (the server's error codes, mostly). */
export type PasswordError =
  | 'invalid_credentials'
  | 'email_taken'
  | 'too_many_attempts'
  | 'signup_disabled'
  | 'password_login_disabled'
  | 'invalid_token'
  | 'invalid_invite'
  | 'blocked'
  | 'keys_changed'
  /** Email codes (nLGOWYoo): none was sent along, it's wrong, or it ran out (ask for a new one) */
  | 'code_required'
  | 'wrong_code'
  | 'expired_code'
  | 'unreachable'
  | 'failed';

/**
 * Checks the login password (a derived authKey; `oldPassword` the same from todo's labels, for an
 * account from before, which the server then moves on) without changing anything else.
 */
export async function verifyPassword(
  password: string,
  oldPassword?: string,
): Promise<PasswordError | null> {
  try {
    const res = await call(
      client.api.auth.password.verify.$post({
        json: { password, ...(oldPassword ? { oldPassword } : {}) },
      }),
    );
    return res.ok ? null : passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

async function passwordError(res: Response): Promise<PasswordError> {
  if (res.status === 429) return 'too_many_attempts';
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  const known: PasswordError[] = [
    'invalid_credentials',
    'email_taken',
    'signup_disabled',
    'password_login_disabled',
    'invalid_token',
    'invalid_invite',
    'blocked',
    'keys_changed',
    'code_required',
    'wrong_code',
    'expired_code',
  ];
  return known.find((e) => e === body.error) ?? 'failed';
}

/**
 * A server's answer for a minute, so screens asking one after the other (the start screen, then
 * Log in) have it at once: Log in is drawn whole in its first frame, not a row later. Not the app's
 * signed-in server (`''` there): another one may be signed in to a moment later.
 */
const methodsAsked = new Map<
  string,
  { at: number; got: Promise<AuthMethods>; known?: { methods: AuthMethods | null } }
>();

/**
 * The server's answer if it already came (null: it couldn't be reached), so a screen can be drawn
 * whole at once instead of a row popping in a frame later; undefined while nobody has it yet.
 */
export function knownAuthMethods(server = ''): { methods: AuthMethods | null } | undefined {
  return methodsAsked.get(server)?.known;
}

/**
 * The logins a server offers. In the app, `server` is the origin typed on the login screen;
 * without it, the server signed in to (apiFetch, since in the app `/api` is the app's own origin).
 */
export function getAuthMethods(server = ''): Promise<AuthMethods> {
  if (isBundled && !server) return askAuthMethods(server);
  const kept = methodsAsked.get(server);
  if (kept && Date.now() - kept.at < 60_000) return kept.got;
  const got = askAuthMethods(server);
  const entry: { at: number; got: Promise<AuthMethods>; known?: { methods: AuthMethods | null } } =
    { at: Date.now(), got };
  methodsAsked.set(server, entry);
  got.then(
    (methods) => (entry.known = { methods }),
    () => (entry.known = { methods: null }),
  );
  // (A failure is kept only for a few seconds: the next screen right after gets it at once too,
  // a later one asks again.)
  got.catch(() => setTimeout(() => methodsAsked.delete(server), 10_000));
  return got;
}

async function askAuthMethods(server: string): Promise<AuthMethods> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const res = await (server
    ? fetch(`${server}/api/auth/methods`, { signal })
    : apiFetch('/api/auth/methods', { signal }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as AuthMethods;
}

/** Who runs a server and which outside services it uses, for the privacy note (`server` as above). */
export async function getInstanceInfo(server = ''): Promise<InstanceInfo> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const res = await (server
    ? fetch(`${server}/api/instance`, { signal })
    : apiFetch('/api/instance', { signal }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as InstanceInfo;
}

/**
 * What a password account's login keys are derived with (@ensydo/client loginParams; an older
 * server: PARAMS_BEFORE), or why it can't say.
 */
export async function loginParams(email: string): Promise<LoginParams | PasswordError> {
  try {
    return await askLoginParams(client, email);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    if (err instanceof ApiError)
      return err.status === 429
        ? 'too_many_attempts'
        : err.message === 'password_login_disabled'
          ? 'password_login_disabled'
          : 'failed';
    // WeakLoginParamsError, or an answer that isn't one.
    return 'failed';
  }
}

/**
 * The keys for a new password (sign-up, reset): DEFAULT_KDF (or what this device can allocate),
 * unless the server is from before per-account parameters (`before`): it takes LOGIN_KDF only.
 */
async function newPasswordKeys(
  email: string,
  password: string,
  /** The server's answer, if asked already */
  asked?: LoginParams,
): Promise<{ keys: LoginKeys; kdf?: LoginKeys['kdf'] } | PasswordError> {
  const params = asked ?? (await loginParams(email));
  if (typeof params === 'string') return params;
  if (params === PARAMS_BEFORE)
    return { keys: await loginKeysInWorker(email, password, { ...PARAMS_BEFORE, labels: 2 }) };
  const keys = await newLoginKeysInWorker(email, password);
  return { keys, kdf: keys.kdf };
}

/**
 * The campaign signup-ref.ts kept, if valid (core's SIGNUP_REF, written out: read here so that
 * module loads only when an address had one).
 */
function storedSignupRef(): string | undefined {
  try {
    const ref = localStorage.getItem('ensydo:signup-ref');
    return ref && /^[a-z0-9][a-z0-9-]{0,39}$/.test(ref) ? ref : undefined;
  } catch {
    return undefined;
  }
}

/** Where the login device tokens are kept: `{ [email]: token }` (newest last, a few). */
const DEVICES_KEY = 'ensydo:login-devices';

/**
 * This device's token for `email` from an earlier login or sign-up: with it, failed logins from
 * elsewhere can't lock this device out of the account (the server's login-devices.ts).
 */
function loginDevice(email: string): string | undefined {
  try {
    const all = JSON.parse(localStorage.getItem(DEVICES_KEY) ?? '{}') as Record<string, unknown>;
    const token = all[email.toLowerCase()];
    return typeof token === 'string' ? token : undefined;
  } catch {
    return undefined;
  }
}

/** Drops `email`'s device token (its account was deleted). */
export function forgetLoginDevice(email: string) {
  try {
    const all = JSON.parse(localStorage.getItem(DEVICES_KEY) ?? '{}') as Record<string, string>;
    delete all[email.toLowerCase()];
    localStorage.setItem(DEVICES_KEY, JSON.stringify(all));
  } catch {
    // Nothing kept.
  }
}

function keepLoginDevice(email: string, token: string) {
  try {
    const all = JSON.parse(localStorage.getItem(DEVICES_KEY) ?? '{}') as Record<string, string>;
    delete all[email.toLowerCase()];
    all[email.toLowerCase()] = token;
    const kept = Object.entries(all).slice(-5);
    localStorage.setItem(DEVICES_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // No storage: the per-address limit applies, as on a new device.
  }
}

/**
 * Logs in (or signs up) with email and password. On the web the server sets the session cookie;
 * the app gets its token back. Returns why it failed, if it did; `params` are what the account's
 * keys came from (PARAMS_BEFORE: an older server).
 */
export async function passwordLogin(
  mode: 'login' | 'signup',
  email: string,
  password: string,
  /** Signing up with an admin's invitation (the join link's token) */
  invite?: string,
  /** Signing up: the code mailed to `email` (requestSignupCode; nLGOWYoo) */
  code?: string,
): Promise<
  | {
      token?: string;
      /** Two-step sign-in is on: no session yet, twoStepLogin with this and the code */
      twoStep?: string;
      keys: LoginKeys;
      params: LoginParams;
    }
  | PasswordError
> {
  // The server gets a key derived from the password, never the password: the password also
  // unlocks the data (see deriveLoginKeys), with the account's parameters, asked for first. An
  // account from an older version may still have the hash of the one from todo's labels (`old`,
  // when the server says labels 1), which the server swaps for the new one's at login.
  let params = await loginParams(email);
  if (typeof params === 'string') return params;
  if (mode === 'signup') {
    const fresh = await newPasswordKeys(email, password, params);
    if (typeof fresh === 'string') return fresh;
    const { keys, kdf } = fresh;
    return sent(
      email,
      client.api.auth.password.signup.$post({
        json: {
          email,
          password: keys.authKey,
          ...(isBundled ? { app: true } : {}),
          ...(kdf ? { kdf } : {}),
          locale: getLocale(),
          ...(invite ? { invite } : {}),
          ...(code ? { code } : {}),
          ...(storedSignupRef() ? { ref: storedSignupRef() } : {}),
        },
      }),
      keys,
      params,
    );
  }
  const device = loginDevice(email);
  for (let attempt = 0; ; attempt++) {
    const keys = await loginKeysInWorker(email, password, params);
    const result = await sent(
      email,
      client.api.auth.password.login.$post({
        json: {
          email,
          password: keys.authKey,
          ...(isBundled ? { app: true } : {}),
          ...(keys.old ? { oldPassword: keys.old.authKey } : {}),
          ...(device ? { device } : {}),
        },
      }),
      keys,
      params,
    );
    if (result !== 'invalid_credentials' || attempt > 0) return result;
    // Another device may have moved the account to stronger parameters since they were asked
    // for (Account.strengthenLogin): asked again, other ones get one more try.
    const now = await loginParams(email);
    if (typeof now === 'string' || (sameKdf(now.kdf, params.kdf) && now.labels === params.labels))
      return result;
    params = now;
  }
}

/** A sign-up's or login's answer, with the keys it was made with. */
async function sent(
  email: string,
  request: Promise<Response>,
  keys: LoginKeys,
  params: LoginParams,
): Promise<
  { token?: string; twoStep?: string; keys: LoginKeys; params: LoginParams } | PasswordError
> {
  try {
    const res: Response = await call(request);
    if (!res.ok) return passwordError(res);
    const { device, ...answer } = (await res.json()) as {
      token?: string;
      twoStep?: string;
      device?: string;
    };
    if (device) keepLoginDevice(email, device);
    return { ...answer, keys, params };
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** Asks the server to email a password reset link. Null when sent (or the email is unknown). */
export async function forgotPassword(
  email: string,
  locale: 'en' | 'de',
): Promise<PasswordError | null> {
  try {
    const res = await call(client.api.auth.password.forgot.$post({ json: { email, locale } }));
    return res.ok ? null : passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** What a reset link's page asks first (whether there's data to open), or why it doesn't work. */
export async function checkPasswordReset(
  token: string,
  email: string,
): Promise<ResetCheck | PasswordError> {
  try {
    const res = await call(client.api.auth.password.reset.check.$post({ json: { token, email } }));
    if (!res.ok) return passwordError(res);
    return (await res.json()) as ResetCheck;
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** What a password reset revoked (the `revoked` of POST /api/auth/password/reset's answer). */
export interface Revoked {
  apiKeys: number;
  agents: number;
  /** From servers before passkeys went with a reset: none */
  passkeys?: number;
}

/**
 * Sets a new password with a reset link's token and logs in, like passwordLogin. An account
 * with data either keeps it (`masterKey`, opened with the recovery key or a passkey, is wrapped
 * with the new password here) or starts over empty (`startOver`). `passkey`: the ID of the
 * passkey that opened it, the one the server keeps (it removes the others).
 */
export async function resetPassword(
  token: string,
  email: string,
  password: string,
  data?:
    | { masterKey: Uint8Array; keys: NonNullable<ResetCheck['keys']>; passkey?: string }
    | 'startOver',
  /** Two-step sign-in's code (or a backup code) when the check said it's on (nLGOWYoo) */
  code?: string,
): Promise<{ token?: string; keys: LoginKeys; revoked?: Revoked } | PasswordError> {
  const fresh = await newPasswordKeys(email, password);
  if (typeof fresh === 'string') return fresh;
  const { authKey, wrapKey } = fresh.keys;
  const keys =
    data && data !== 'startOver'
      ? {
          blob: {
            v: 2 as const,
            passphrase: await wrapWithLoginKey(data.masterKey, wrapKey, fresh.keys.kdf),
            recovery: data.keys.recovery,
          },
          rev: data.keys.rev,
        }
      : undefined;
  const json = {
    token,
    email,
    password: authKey,
    ...(fresh.kdf ? { kdf: fresh.kdf } : {}),
    ...(keys ? { keys } : {}),
    ...(data === 'startOver' ? { startOver: true as const } : {}),
    ...(keys && data !== 'startOver' && data?.passkey ? { passkey: data.passkey } : {}),
    ...(code ? { code } : {}),
    ...(isBundled ? { app: true } : {}),
  };
  try {
    const res = await call(client.api.auth.password.reset.$post({ json }));
    if (!res.ok) return passwordError(res);
    return {
      ...((await res.json()) as { token?: string; revoked?: Revoked }),
      keys: fresh.keys,
    };
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/**
 * Changes the password; the server ends this user's other sessions. Null on success. `kdf`: what
 * the new password's keys were derived with (none: LOGIN_KDF, for a server from before).
 */
export async function changePassword(
  current: string,
  password: string,
  kdf: LoginKeys['kdf'] | undefined,
  keys?: { blob: KeyBlob; rev: number },
  /** `current` from todo's labels (verifyPassword's oldPassword) */
  oldCurrent?: string,
): Promise<PasswordError | 'conflict' | null> {
  try {
    const res = await call(
      client.api.auth.password.change.$post({
        json: {
          current,
          password,
          keys,
          ...(kdf ? { kdf } : {}),
          ...(oldCurrent ? { oldCurrent } : {}),
        },
      }),
    );
    if (res.status === 409) return 'conflict';
    return res.ok ? null : passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/**
 * The same password on stronger parameters (the move, server strengthenPassword): `current` (and
 * `oldCurrent`) from the account's parameters, `password` from `kdf`, and with a login slot the
 * blob with it wrapped again. 'conflict' when the password or the blob changed meanwhile.
 */
export async function strengthenPassword(
  current: string,
  oldCurrent: string | undefined,
  password: string,
  kdf: LoginKeys['kdf'],
  keys: { blob: KeyBlob; rev: number } | undefined,
): Promise<PasswordError | 'conflict' | null> {
  try {
    const res = await call(
      client.api.auth.password.strengthen.$post({
        json: {
          current,
          password,
          kdf,
          ...(keys ? { keys } : {}),
          ...(oldCurrent ? { oldCurrent } : {}),
        },
      }),
    );
    if (res.status === 409) return 'conflict';
    return res.ok ? null : passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/**
 * Moves a password account to a new email (nLGOWYoo): `current` is the password's authKey from
 * the current address, `password` and `keys` the login from the new one. `changed`: done (the
 * address wasn't confirmed); else it waits for the link sent to `pending`.
 */
export async function changeEmail(body: {
  email: string;
  current: string;
  oldCurrent?: string;
  password: string;
  /** What `password` was derived with (absent: LOGIN_KDF, an older server) */
  kdf?: LoginKeys['kdf'];
  keys?: { blob: KeyBlob; rev: number };
  /** The code mailed to the new address (requestEmailCode) */
  code?: string;
}): Promise<null | PasswordError | 'same_email' | 'conflict'> {
  try {
    const res = await call(
      client.api.auth.email.change.$post({ json: { ...body, locale: getLocale() } }),
    );
    if (res.ok) return null;
    const status: number = res.status;
    const error = (
      (await res
        .clone()
        .json()
        .catch(() => ({}))) as { error?: string }
    ).error;
    if (error === 'same_email') return 'same_email';
    if (status === 409 && error === 'keys_changed') return 'conflict';
    return passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/**
 * Asks for a code to prove an address before signing up (nLGOWYoo): 'sent', 'no_mail' (this
 * server can't mail: no code needed), or why not. An address with an account gets a mail saying
 * so instead, with the same answer.
 */
export async function requestSignupCode(
  email: string,
  invite?: string,
): Promise<'sent' | 'no_mail' | PasswordError> {
  try {
    const res = await call(
      client.api.auth.signup.code.$post({
        json: { email, locale: getLocale(), ...(invite ? { invite } : {}) },
      }),
    );
    const status: number = res.status;
    if (status === 204) return 'sent';
    if (status === 404) return 'no_mail';
    return passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** A code to the new address of an email change, or to confirm the account's address. */
export async function requestEmailCode(
  purpose: 'change' | 'confirm',
  email?: string,
): Promise<'sent' | 'no_mail' | 'email_taken' | 'same_email' | 'already_verified' | PasswordError> {
  try {
    const res = await call(
      client.api.auth.email.code.$post({
        json: { purpose, locale: getLocale(), ...(email ? { email } : {}) },
      }),
    );
    const status: number = res.status;
    if (status === 204) return 'sent';
    if (status === 404) return 'no_mail';
    const error = (
      (await res
        .clone()
        .json()
        .catch(() => ({}))) as { error?: string }
    ).error;
    if (error === 'email_taken' || error === 'same_email' || error === 'already_verified')
      return error;
    return passwordError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** Confirms the account's email with the code mailed to it (requestEmailCode 'confirm'). */
export async function confirmEmail(
  code: string,
): Promise<null | 'wrong_code' | 'expired_code' | 'unreachable' | 'failed'> {
  try {
    const res = await call(client.api.auth.email.confirm.$post({ json: { code } }));
    if (res.ok) return null;
    const error = ((await res.json().catch(() => ({}))) as { error?: string }).error;
    return error === 'wrong_code' || error === 'expired_code' ? error : 'failed';
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** A calendar as fetched by the server (or the app itself): new (200) or unchanged since `etag` (304). */
export type { CalendarFetch };

/**
 * Has the server fetch a calendar link (hosts don't let browsers fetch them). Throws
 * NetworkError when offline.
 */
export async function fetchCalendar(
  url: string,
  cached: { etag?: string; lastModified?: string } = {},
): Promise<CalendarFetch> {
  const res = await call(
    client.api.calendar.fetch.$post(
      { json: { url, ...cached } },
      // The server waits up to 20 s for the calendar's host.
      { init: { signal: AbortSignal.timeout(30_000) } },
    ),
  );
  return (await res.json()) as CalendarFetch;
}

/**
 * Has the server read a web page's title (u16iJLeB; only when the user switched it on): null when
 * the page has none or can't be read. Throws NetworkError when offline.
 */
export async function fetchLinkTitle(url: string): Promise<string | null> {
  const res = await call(
    client.api['link-title'].$post(
      { json: { url } },
      // The server waits up to 8 s for the page.
      { init: { signal: AbortSignal.timeout(12_000) } },
    ),
  );
  if (!res.ok) return null;
  const { title } = (await res.json()) as { title?: string | null };
  return title ?? null;
}

// Admins: Admin (the server's routes/admin.ts).

/** Who invited, for the join page; null when the link no longer works. */
export async function previewInvitation(token: string): Promise<InvitationPreview | null> {
  // In the body, not the URL: a token in a query lands in the proxy's access log.
  const res = await call(client.api.auth.invitation.$post({ json: { token } }));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`invitation: ${res.status}`);
  return (await res.json()) as InvitationPreview;
}

/**
 * A one-time handle for an invitation, for the Google Play link's referrer (lib/play-invite.ts;
 * crates/ensydo-server/src/invitations.rs). Null when the server makes none (the link no longer
 * works, no Play, too many asked).
 */
export async function joinHandle(token: string): Promise<string | null> {
  const res = await call(client.api.auth.invitation.handle.$post({ json: { token } }));
  if (!res.ok) return null;
  return ((await res.json()) as { handle: string }).handle;
}

/**
 * The invitation's token for a handle from the app's install referrer, once (null when it's used,
 * expired or unknown). Throws when the server can't be reached: the next start asks again.
 */
export async function claimJoinHandle(handle: string): Promise<string | null> {
  const res = await call(client.api.auth.invitation.claim.$post({ json: { handle } }));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`invitation claim: ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

export async function listInvitations(): Promise<InvitationInfo[]> {
  const res = await call(client.api.admin.invitations.$get());
  if (!res.ok) throw new Error(`invitations: ${res.status}`);
  return (await res.json()) as InvitationInfo[];
}

/** Invites someone (again): emails the link when the server can; the link is only shown now. */
export async function createInvitation(
  email: string,
  name: string | null,
  locale: 'en' | 'de',
  freePlan = false,
): Promise<CreatedInvitation> {
  const res = await call(
    client.api.admin.invitations.$post({
      json: { email, locale, ...(name ? { name } : {}), ...(freePlan ? { freePlan } : {}) },
    }),
  );
  if (res.status === 429) throw new LimitError('invite');
  if (!res.ok) throw new Error(`invite: ${res.status}`);
  return (await res.json()) as CreatedInvitation;
}

/** People someone wants to share a list with, asking the admins to invite them. */
export async function listJoinRequests(): Promise<JoinRequestInfo[]> {
  const res = await call(client.api.admin['join-requests'].$get());
  if (!res.ok) throw new Error(`join requests: ${res.status}`);
  return (await res.json()) as JoinRequestInfo[];
}

/** Turns a request down (gone already counts as done). */
export async function dismissJoinRequest(email: string): Promise<void> {
  const res: Response = await call(
    client.api.admin['join-requests'].dismiss.$post({ json: { email } }),
  );
  if (!res.ok && res.status !== 404) throw new Error(`dismiss request: ${res.status}`);
}

export async function withdrawInvitation(id: string): Promise<void> {
  const res: Response = await call(client.api.admin.invitations[':id'].$delete({ param: { id } }));
  // 404: used or withdrawn meanwhile; either way it's no longer open.
  if (!res.ok && res.status !== 404) throw new Error(`withdraw: ${res.status}`);
}

export async function listAccounts(): Promise<AccountInfo[]> {
  const res = await call(client.api.admin.users.$get());
  if (!res.ok) throw new Error(`accounts: ${res.status}`);
  return (await res.json()) as AccountInfo[];
}

/** Makes or removes an admin, blocks or unblocks; the refusal's code, or null when done. */
/** Why deleting an account didn't work. */
export type DeleteAccountError =
  | 'invalid_credentials'
  | 'too_many_attempts'
  | 'last_admin'
  | 'shared_lists'
  | 'self'
  | 'not_found'
  | 'unreachable'
  | 'failed';

const deleteError = async (res: Response): Promise<DeleteAccountError> => {
  if (res.status === 429) return 'too_many_attempts';
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  const known: DeleteAccountError[] = [
    'invalid_credentials',
    'last_admin',
    'shared_lists',
    'self',
    'not_found',
  ];
  return known.find((e) => e === body.error) ?? 'failed';
};

/**
 * Deletes this user's account (Settings › Sign-in & unlock): `password` is the authKey of a
 * password account; `lists` says who takes over each shared list this user owns (null: delete).
 */
export async function deleteAccount(req: {
  password?: string;
  oldPassword?: string;
  lists: { list: string; to: string | null }[];
}): Promise<DeletedAccountInfo | DeleteAccountError> {
  try {
    const res = await call(client.api.me.delete.$post({ json: req }));
    return res.ok ? ((await res.json()) as DeletedAccountInfo) : deleteError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

/** An admin deletes someone else's account (Admin › People). */
export async function deleteUser(id: string): Promise<DeleteAccountError | null> {
  try {
    const res = await call(client.api.admin.users[':id'].$delete({ param: { id } }));
    return res.ok ? null : deleteError(res);
  } catch (err) {
    if (err instanceof NetworkError) return 'unreachable';
    throw err;
  }
}

export async function updateAccount(
  id: string,
  change: { admin?: boolean; blocked?: boolean; freePlan?: false | { until: string | null } },
): Promise<'last_admin' | 'self' | 'blocked' | 'not_found' | null> {
  const res = await call(client.api.admin.users[':id'].$put({ param: { id }, json: change }));
  if (res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (body.error === 'last_admin' || body.error === 'self' || body.error === 'blocked')
    return body.error;
  if (res.status === 404) return 'not_found';
  throw new Error(`account: ${res.status}`);
}

/**
 * Paid sync (lib/billing.svelte.ts): the payment page for a price, to open in the browser. Already
 * subscribed (another device, a second tab): the portal instead, where the plan is changed.
 */
export async function billingCheckout(price: 'month' | 'year'): Promise<string> {
  const res = await call(client.api.billing.checkout.$post({ json: { price } }));
  if (res.status === 409) return billingPortal();
  if (!res.ok) throw new Error(`checkout: ${res.status}`);
  return ((await res.json()) as { url: string }).url;
}

/**
 * The sync flow's free trial (T0GEFYhj), right after the new account: started, or why not (then
 * the flow offers a plan). Throws on a failed request.
 */
export async function startTrial(body: TrialStart): Promise<TrialStartResponse> {
  const res = await call(client.api.billing.trial.$post({ json: body }));
  if (!res.ok) throw new Error(`trial: ${res.status}`);
  return (await res.json()) as TrialStartResponse;
}

/**
 * A purchase in an app store (the Play build, H4wPz55r) for the server to check and apply: the plan
 * now, or why not (`error`: `already_subscribed`, `claimed`, `wrong_account`, …). Throws when the
 * server can't be reached or answers something else.
 */
export async function billingVerify(
  body: VerifyPurchase,
): Promise<{ plan: PlanInfo | null } | { error: string }> {
  const res = await call(client.api.billing.verify.$post({ json: body }));
  if (res.ok) return (await res.json()) as VerifyPurchaseResponse;
  if (res.status >= 400 && res.status < 500) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return { error: body.error };
  }
  throw new Error(`verify: ${res.status}`);
}

/** The payment provider's page to manage the plan (payment method, invoices, cancel). */
export async function billingPortal(): Promise<string> {
  const res = await call(client.api.billing.portal.$post());
  if (!res.ok) throw new Error(`portal: ${res.status}`);
  return ((await res.json()) as { url: string }).url;
}

/** The placeholder checkout (BILLING=sandbox): the plan of the account its link names. */
export async function sandboxPlan(ref: string): Promise<{
  plan: PlanInfo | null;
  prices: { id: 'month' | 'year'; amount: number; currency: string }[];
} | null> {
  const res = await call(client.api.billing.sandbox.plan.$post({ json: { ref } }));
  if (!res.ok) return null;
  return (await res.json()) as {
    plan: PlanInfo | null;
    prices: { id: 'month' | 'year'; amount: number; currency: string }[];
  };
}

/** The placeholder checkout's buttons: what a real provider would report. */
export async function sandboxEvent(
  ref: string,
  kind: 'paid' | 'failed' | 'cancelled',
  price?: 'month' | 'year',
): Promise<boolean> {
  const res = await call(
    client.api.billing.sandbox.$post({ json: { ref, kind, ...(price ? { price } : {}) } }),
  );
  return res.ok;
}
