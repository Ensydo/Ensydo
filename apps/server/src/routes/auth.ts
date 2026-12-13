import { vValidator } from '@hono/valibot-validator';
import {
  KdfParamsSchema,
  PutKeysSchema,
  type KdfParams,
  type KeyBlob,
  type LoginParams,
  type RecoverySlot,
  type ResetCheck,
  type AuthMethods,
  type InvitationPreview,
  type InstanceInfo,
  SIGNUP_REF,
} from '@ensydo/core/protocol';
import {
  acceptableLoginKdf,
  coarseUserAgent,
  DEFAULT_KDF,
  LOGIN_KDF,
  loginSlotKdf,
  sameKdf,
} from '@ensydo/core';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html } from 'hono/html';
import * as v from 'valibot';
import {
  createAppCode,
  createPasswordReset,
  createPasswordUser,
  createSession,
  deleteSession,
  fromExtension,
  findPasswordUser,
  getPasswordHash,
  upgradeHash,
  markAuthed,
  markEmailVerified,
  setPassword,
  strengthenPassword,
  takeAppCode,
  peekPasswordReset,
  revokeWaysIn,
  takePasswordReset,
} from '../auth';
import { deleteAccount } from '../accounts';
import { replaceEmail } from '../email-change';
import { checkEmailCode, createEmailCode } from '../email-codes';
import { previewInvitation, useInvitation } from '../invitations';
import { claimJoinHandle, createJoinHandle } from '../join-handles';
import {
  pendingInviters,
  pendingVia,
  previewPendingToken,
  usePendingToken,
} from '../pending-shares';
import { billingInfo } from '../billing';
import { SharedLimiter } from '../limits';
import { DEFAULT_LIMITS } from '../quotas';
import {
  emailPasswordReset,
  emailSignInAdded,
  emailChanged,
  emailCode,
  emailHaveAccount,
  type MailSender,
  type SignInAdded,
} from '../mail';
import {
  argon2Slots,
  dummyHash,
  hashPassword,
  LoginThrottle,
  MIN_PASSWORD_LENGTH,
  verifyLogin,
} from '../passwords';
import { clearSessionCookie, setSessionCookie } from '../session-cookie';
import { isLoginDevice, newLoginDevice } from '../login-devices';
import { ANDROID_PACKAGE, discoveryOn, provesEmails } from '../config';
import { emailLookup, withEmails } from '../data-key';
import type { Sql } from '../db';
import { isSetupToken, setupAccount, setupPending, SetupRefused } from '../setup-token';
import { EmailSchema, LocaleSchema, type RouteContext } from './context';
import { createLink } from './links';
import { TwoStepCodeSchema } from './two-step';
import { answerChallenge, checkCode, createChallenge, twoStepOn, twoStepState } from '../two-step';

const AppChallengeSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
const AppStateSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{16,64}$/));
/** The port the desktop app listens on for its login (apps/desktop/src/loopback.ts) */
const LoopbackPortSchema = v.pipe(v.number(), v.integer(), v.minValue(1024), v.maxValue(65535));
const AppHandoffSchema = v.object({
  challenge: AppChallengeSchema,
  state: AppStateSchema,
  /**
   * The desktop app asked (its redirect is desktopCallback at `port`), or the browser extension
   * (APP_DONE, which it watches in the tab it opened); else the Android app.
   */
  to: v.optional(v.picklist(['desktop', 'extension'])),
  port: v.optional(LoopbackPortSchema),
});
const AppTokenSchema = v.object({
  code: v.pipe(v.string(), v.maxLength(100)),
  verifier: v.pipe(v.string(), v.minLength(43), v.maxLength(128)),
});

/**
 * The Android app's login redirect on servers without App Link login (a private-use URI scheme,
 * RFC 8252). Any app can claim the scheme and start a login of its own to catch the code, so
 * where the official app verifies the server's host (config.appLinkLogin) the login comes back
 * through APP_LINK_CALLBACK instead, which Android opens only in the app the server's
 * /.well-known/assetlinks.json names.
 */
export const APP_CALLBACK = 'com.ensydo.app://auth';
/** The Android app's login redirect as a verified App Link (AndroidManifest.xml), on this server. */
export const APP_LINK_CALLBACK = '/api/auth/app-callback';
/**
 * The browser extension's login redirect: a page of the server's own, whose URL the extension
 * watches in the login tab (it can't receive a private-use scheme).
 */
export const APP_DONE = '/api/auth/app-done';
/**
 * The desktop app's login redirect: a loopback address at the port the app listens on for this
 * login (RFC 8252 §7.3; apps/desktop/src/loopback.ts), which no other program can hold while it
 * does. A private-use scheme such as `ensydo://auth` is no option: any program (and on Android any
 * app) can claim it, getting the code and, with the hand-off, the master key.
 */
export const desktopCallback = (port: number) => `http://127.0.0.1:${port}/auth`;

/**
 * A browser on a phone or tablet: the desktop app can't have opened it (it opens the computer's
 * own browser), so a desktop sign-in from one is another app's doing. On a phone, any app can
 * listen on 127.0.0.1 too.
 */
export const mobileBrowser = (userAgent: string | undefined) =>
  !!userAgent && /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
const APP_CODE_TTL_MS = 2 * 60_000;

/** An invitation link's token (invitations.ts) */
const InviteTokenSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
const InvitationPeekSchema = v.object({ token: InviteTokenSchema });
/** A join handle (join-handles.ts): 32 random bytes, base64url */
const JoinHandleSchema = v.object({ handle: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)) });
const NewPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(1024));
/**
 * What a client derived a new password's login keys with (core newLoginKeys); none: LOGIN_KDF
 * (older apps). Never less than LOGIN_KDF, so no account gets parameters other
 * apps refuse to derive with.
 */
const LoginKdfSchema = v.pipe(KdfParamsSchema, v.check(acceptableLoginKdf));
const LoginParamsRequestSchema = v.object({ email: EmailSchema });
/** A sign-up's campaign (core's SIGNUP_REF) */
const SignupRefSchema = v.pipe(v.string(), v.regex(SIGNUP_REF));

const PasswordLoginSchema = v.object({
  email: EmailSchema,
  password: v.pipe(v.string(), v.maxLength(1024)),
  /**
   * The same password's authKey from todo's labels (core legacy-labels.ts), for a hash
   * made with todo's labels: checked when `password` doesn't match, and then replaced by its hash.
   */
  oldPassword: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  /** The Android app: answer with the token instead of a cookie. */
  app: v.optional(v.boolean()),
  /** This device's token for the address (login-devices.ts), from an earlier login or sign-up */
  device: v.optional(v.pipe(v.string(), v.maxLength(128))),
});
const SignupSchema = v.object({
  ...PasswordLoginSchema.entries,
  password: NewPasswordSchema,
  oldPassword: v.optional(v.never()),
  device: v.optional(v.never()),
  kdf: v.optional(LoginKdfSchema),
  /** The language of the confirmation email */
  locale: v.optional(LocaleSchema),
  /** An admin's invitation (needed when PASSWORD_SIGNUP=invite) */
  invite: v.optional(InviteTokenSchema),
  /**
   * The code mailed to `email` (POST /auth/signup/code; nLGOWYoo): needed on a server with
   * email, unless the invitation was sent to this same address.
   */
  code: v.optional(v.pipe(v.string(), v.maxLength(16))),
  /** The campaign of the link that opened the app (ensydo.com's ?ref=; Aq2zw1u5) */
  // An invalid one is dropped, never a reason to refuse the sign-up.
  ref: v.fallback(v.optional(SignupRefSchema), undefined),
});

/** The invitation was used, has expired or was withdrawn: the new account is not created. */
class InvalidInvite extends Error {}
const ChangePasswordSchema = v.object({
  current: v.pipe(v.string(), v.maxLength(1024)),
  /** `current`'s authKey from todo's labels (as PasswordLoginSchema's oldPassword) */
  oldCurrent: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  password: NewPasswordSchema,
  kdf: v.optional(LoginKdfSchema),
  /** The master key wrapped with the new password, saved together with it */
  keys: v.optional(PutKeysSchema),
});
/** The same password's keys on stronger parameters (the move, strengthenPassword). */
const StrengthenPasswordSchema = v.object({
  /** The authKey from the account's current parameters, which the stored hash is of */
  current: v.pipe(v.string(), v.maxLength(1024)),
  /** `current` from todo's labels, for a hash made with todo's labels */
  oldCurrent: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  /** The authKey from `kdf` */
  password: v.pipe(v.string(), v.maxLength(1024)),
  kdf: LoginKdfSchema,
  /** The login slot wrapped with the new wrapKey (needed when the blob has a login slot) */
  keys: v.optional(PutKeysSchema),
});

/**
 * A login slot sent with a password's new keys must say what they were derived with, or the next
 * device would derive with other parameters and not open it.
 */
const slotFits = (keys: { blob: KeyBlob } | undefined, kdf: KdfParams | undefined) =>
  !keys ||
  !('login' in keys.blob.passphrase) ||
  sameKdf(loginSlotKdf(keys.blob.passphrase), kdf ?? LOGIN_KDF);

const ChangeEmailSchema = v.object({
  /** The new address (lower-cased by EmailSchema) */
  email: EmailSchema,
  /** The password's authKey from the current address, and from todo's labels */
  current: v.pipe(v.string(), v.maxLength(1024)),
  oldCurrent: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  /** The code mailed to the new address (POST /auth/email/code) */
  code: v.optional(v.pipe(v.string(), v.maxLength(16))),
  /** The authKey from the new address and the same password, derived with `kdf` */
  password: NewPasswordSchema,
  kdf: v.optional(LoginKdfSchema),
  /** The login slot wrapped with the new address's wrapKey */
  keys: v.optional(PutKeysSchema),
  locale: v.optional(LocaleSchema),
});

const ForgotPasswordSchema = v.object({
  email: EmailSchema,
  /** The language of the email */
  locale: v.optional(LocaleSchema),
});
const ResetTokenSchema = v.object({
  token: v.pipe(v.string(), v.minLength(32), v.maxLength(128)),
  email: EmailSchema,
});
const ResetPasswordSchema = v.object({
  ...ResetTokenSchema.entries,
  password: NewPasswordSchema,
  kdf: v.optional(LoginKdfSchema),
  /** The master key wrapped with the new password (opened with the recovery key or a passkey) */
  keys: v.optional(PutKeysSchema),
  /** Two-step sign-in's code (or a backup code), when it's on (nLGOWYoo, decision 1 A) */
  code: v.optional(TwoStepCodeSchema),
  /** No way to open the data: delete it and start with an empty account (accounts.ts, restart) */
  startOver: v.optional(v.literal(true)),
  /**
   * The passkey that opened the data on the reset page: it stays, every other passkey goes
   * (revokeWaysIn). Only with `keys`, and only if it signed in within the link's lifetime.
   */
  passkey: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  app: v.optional(v.boolean()),
});

/** The web app gets the session as a cookie; the Android app gets its token. */
export function sessionAnswer(
  c: Context,
  token: string,
  app: boolean | undefined,
  secure: boolean,
): { token?: string } {
  if (app) return { token };
  setSessionCookie(c, token, secure);
  return {};
}

/**
 * Emails the user that a way in was added (a passkey, an API key, a paired agent),
 * with how the account signs in now. Only to a confirmed address: anyone can sign up with someone
 * else's. Not awaited by the caller; a failure is only logged (without the address).
 */
export function signInAdded(
  sql: Sql,
  mail: MailSender | undefined,
  appUrl: URL,
  userId: string,
  added: SignInAdded['added'],
  userAgent: string | undefined,
): void {
  if (!mail) return;
  void (async () => {
    const [user] = withEmails(
      await sql<{ email: Buffer | null; locale: string; password: boolean; passkeys: number }[]>`
      select email_enc as email, locale, password_hash is not null as password,
        (select count(*)::int from passkeys where user_id = ${userId}) as passkeys
      from users where id = ${userId} and email_verified`,
    );
    if (!user?.email) return;
    await emailSignInAdded(mail, appUrl, user.email, user.locale, {
      added,
      device: userAgent ? coarseUserAgent(userAgent, false) : null,
      methods: { password: user.password, passkeys: user.passkeys },
    });
  })().catch((err: unknown) =>
    console.warn('sign-in notice email failed:', (err as Error).message),
  );
}

/** Password login, the apps' sign-in through the browser, email confirmation. */
export function authRoutes({
  config,
  sql,
  mail,
  feed,
  secure,
  counter,
  sessionToken,
  requireUser,
  requireHuman,
  clientIp,
}: RouteContext) {
  /** Addresses are proven with a code (ENSYDO_EMAILS_VERIFIED=false); else they count as is. */
  const proves = provesEmails(config, mail);
  const HOUR = 60 * 60_000;
  /**
   * Failed logins: per address and email (guessing one password), per address (trying many
   * emails), per email from anywhere (spread over many addresses; high, so nobody can lock
   * someone out easily). Also failed password checks per user (`change:<id>`).
   */
  const throttle = new LoginThrottle(counter, 'login');
  /**
   * verifyLogin said 'old' (a hash from todo's labels): the hash of the authKey from Ensydo's takes
   * its place. Best effort: the next login tries again.
   */
  const upgradeLogin = async (userId: string, oldHash: string, password: string) => {
    try {
      const hash = await argon2Slots.run(() => hashPassword(password));
      if (hash) await upgradeHash(sql, userId, oldHash, hash);
    } catch (err) {
      console.warn('upgrading a password hash failed:', (err as Error).message);
    }
  };
  const ipFailures = new LoginThrottle(counter, 'login-ip', 50, 15 * 60_000);
  const emailFailures = new LoginThrottle(counter, 'login-email', 100, HOUR);
  /** Failed logins per device token (login-devices.ts), from anywhere: in place of emailFailures */
  const deviceFailures = new LoginThrottle(counter, 'login-device', 20, HOUR);
  /** Two-step codes per account, across its login attempts: 10 per 15 minutes (nLGOWYoo) */
  const codeFailures = new LoginThrottle(counter, 'two-step-code');
  /** Code emails per address and per account (nLGOWYoo): a few, not a way to flood an inbox. */
  const codeMails = new SharedLimiter(counter, 'code-mail', 5, HOUR);
  /**
   * Confirmation codes (QTz8rUC7), apart from codeMails: an account may carry anyone's address
   * unconfirmed, and mustn't use up that person's sign-up and change codes.
   */
  const confirmMails = new SharedLimiter(counter, 'confirm-mail', 3, HOUR);
  /** Reset emails per address: a few, so nobody can flood someone's inbox. */
  const resetMails = new SharedLimiter(counter, 'reset-mail', 3, HOUR);
  /**
   * Auth mails the whole server sends an hour to addresses nobody signed in asked for (sign-up
   * codes, resets, "you already have an account"; AUTH_MAILS_PER_HOUR), on top of the per-address and per-IP limits (yHxA385P): many addresses from
   * many IPs mustn't turn it into a mail cannon that gets its sender blocked.
   */
  const authMails = new SharedLimiter(
    counter,
    'auth-mail',
    config.limits?.authMails ?? config.authMailsPerHour ?? DEFAULT_LIMITS.authMails,
    HOUR,
  );
  /** Takes one from the server-wide cap; a warning in the log when it's used up. */
  const takeAuthMail = async () => {
    if (await authMails.take('all')) return true;
    console.warn('the hourly cap on auth mails is reached: answering too_many_attempts');
    return false;
  };
  /** Requests that send email or create accounts, per client address. */
  const perIp = new SharedLimiter(counter, 'signup-ip', 20, HOUR);
  /** Invitation links looked at, per client address (the join page asks once). */
  const invitePeeks = new SharedLimiter(counter, 'invite-peek', 30, HOUR);
  /** Join handles made and claimed, per client address (one each per invitation installed). */
  const joinHandles = new SharedLimiter(counter, 'join-handle', 30, HOUR);
  /**
   * Login parameters asked for, per client address: each login asks once (a few more for typos).
   * They say whether an email has an older account (3A of VlX9EYBc, like sign-up's email_taken).
   */
  const paramsAsked = new SharedLimiter(counter, 'login-params', 60, HOUR);
  /** Reset links looked at, per client address (the reset page asks once). */
  const resetPeeks = new SharedLimiter(counter, 'reset-peek', 30, HOUR);
  const passwordSignup = config.passwordSignup === 'open';
  /**
   * What the join page shows for a link's token: an admin's invitation, or (on open sign-up only,
   * so it never lets anyone into an invite-only server) a pending share's sign-up link.
   */
  const previewJoin = async (token: string): Promise<InvitationPreview | undefined> => {
    // The setup link (setup-token.ts): no inviter, any address; only while there's no admin.
    if (isSetupToken(config.setupToken, token))
      return (await awaitingSetup()) ? { from: null, email: '' } : undefined;
    return (
      (await previewInvitation(sql, token)) ??
      (passwordSignup ? await previewPendingToken(sql, token) : undefined)
    );
  };
  /** A setup token is set and there's no admin yet: only its link creates an account. */
  const awaitingSetup = setupPending(sql, config.setupToken);
  /** Sign-up without the setup link while it's needed: refused like sign-up that's off. */
  const needsSetup = async (invite: string | undefined) =>
    !isSetupToken(config.setupToken, invite) && (await awaitingSetup());
  const resetOn = !!mail;
  /** All argon2 slots are taken (a burst of logins): try again in a moment. */
  const busy = (c: Context) => c.json({ error: 'busy' }, 429);
  /** A reset's account: its keys (without the login slot), sharing key and unlocking passkeys */
  const sameSlot = (a: RecoverySlot, b: RecoverySlot) =>
    a.nonce === b.nonce && a.ciphertext === b.ciphertext && a.labels === b.labels;
  const resetCheck = async (userId: string): Promise<ResetCheck> => {
    const [row] = await sql<{ blob: KeyBlob; rev: number; public_key: string | null }[]>`
      select b.blob, b.rev, k.public_key from key_blobs b
      left join user_keys k on k.user_id = b.user_id where b.user_id = ${userId}`;
    const twoStep = await twoStepOn(sql, userId);
    if (!row) return { keys: null, ...(twoStep ? { twoStep } : {}) };
    const [count] = await sql<{ n: number }[]>`
      select count(*)::int as n from passkeys where user_id = ${userId} and wrapped_key is not null`;
    return {
      keys: { recovery: row.blob.recovery, rev: row.rev },
      publicKey: row.public_key,
      passkeys: count!.n,
      ...(twoStep ? { twoStep } : {}),
    };
  };
  /** WebAuthn needs a secure context: https, or localhost in development. */
  const passkeysOn =
    config.appUrl.protocol === 'https:' ||
    (config.passkeyRpId ?? config.appUrl.hostname) === 'localhost';

  /**
   * Where an app's sign-in through the browser goes afterwards: the Android app, the browser
   * extension or the desktop app (its loopback port). It carries the app's state back.
   */
  const loginDone = (
    query: string,
    to: 'extension' | 'desktop' | undefined,
    appState: string,
    port: number | undefined,
  ) => {
    const q = `${query}&state=${appState}`;
    if (to === 'extension') return `${APP_DONE}?${q}`;
    if (to === 'desktop' && port) return `${desktopCallback(port)}?${q}`;
    return config.appLinkLogin ? `${appLinkCallback}?${q}` : `${APP_CALLBACK}?${q}`;
  };
  const appLinkCallback = new URL(APP_LINK_CALLBACK, config.appUrl).href;

  return (
    new Hono()
      // Which logins this instance offers, for the login screen.
      .get('/auth/methods', async (c) => {
        // Until the setup link made the admin, sign-up looks invite-only (setup-token.ts).
        const setup = await awaitingSetup();
        return c.json<AuthMethods>({
          password: true,
          signup: passwordSignup && !setup,
          ...(config.passwordSignup === 'invite' || setup ? { inviteOnly: true } : {}),
          ...(resetOn ? { reset: true } : {}),
          ...(passkeysOn ? { passkeyRpId: config.passkeyRpId ?? config.appUrl.hostname } : {}),
          ...(config.androidPlay ? { androidPlay: true } : {}),
        });
      })

      // For the privacy note: who runs this instance and which outside services it uses.
      .get('/instance', (c) =>
        c.json<InstanceInfo>({
          operator: config.operator,
          telemetry: !config.telemetry ? 'none' : config.telemetry.defaultOn ? 'on' : 'off',
          ...(config.usageStats ? { usageStats: true } : {}),
          email: !!config.mail,
          shareInvites: pendingVia(config, !!mail),
          discovery: discoveryOn(config, mail),
          files: !!config.files,
          fcm: !!config.fcm,
          billing: config.billing ? billingInfo(config.billing) : null,
          donate: config.donate ?? null,
          feedback: config.feedback,
          // DOWNLOADS_S3_*: signed links from /api/models (routes/models.ts). MODEL_DIR is
          // served with the web app (static.ts): not by an API-only server.
          models:
            config.models.url ??
            (config.downloads
              ? '/api/models'
              : config.models.dir && config.staticDir
                ? '/models'
                : null),
        }),
      )

      .post(
        '/auth/password/signup',
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', SignupSchema),
        async (c) => {
          const { email, password, kdf, app, invite, code, ref } = c.req.valid('json');
          if ((!passwordSignup && !invite) || (await needsSetup(invite)))
            return c.json({ error: 'signup_disabled' }, 403);
          const ip = clientIp(c);
          if (ip && !(await perIp.take(ip))) return c.json({ error: 'too_many_attempts' }, 429);
          // A bad invitation is refused before the email is looked at: otherwise its answer
          // (email_taken or not) would tell anyone without an invitation who has an account.
          // Using it up in the account's transaction stays the real check.
          const preview = invite ? await previewJoin(invite) : undefined;
          if (invite && !preview) return c.json({ error: 'invalid_invite' }, 400);
          // The address is proven with a code first (nLGOWYoo), unless the invitation came to it,
          // or it's the setup link: only the operator has it (and the join page asks no code).
          const vouched =
            !!preview &&
            (preview.email.toLowerCase() === email || isSetupToken(config.setupToken, invite));
          if (proves && !vouched) {
            if (!code) return c.json({ error: 'code_required' }, 400);
            const checked = await checkEmailCode(sql, 'signup', email, null, code, true);
            if (checked !== 'ok') return c.json({ error: `${checked}_code` }, 400);
          }
          const hash = await argon2Slots.run(() => hashPassword(password));
          if (!hash) return busy(c);
          let invitedEmail: string | undefined;
          let userId: string | undefined;
          try {
            userId = await createPasswordUser(
              sql,
              email,
              hash,
              kdf ?? null,
              // A code proved it; without SMTP nobody could confirm it (docs/decisions.md, "Only
              // verified emails find someone to share with"): it counts as confirmed either way.
              true,
              invite || config.setupToken
                ? async (tx, id) => {
                    // The setup link instead of an invitation (setup-token.ts); throws when it's
                    // needed and missing, or given while an admin exists.
                    if (await setupAccount(tx, config.setupToken, id, invite)) return;
                    if (!invite) return;
                    invitedEmail =
                      (await useInvitation(tx, invite, id)) ??
                      // A pending share's sign-up link (pending-shares.ts), on open sign-up only
                      (passwordSignup ? await usePendingToken(tx, invite) : undefined);
                    if (!invitedEmail) throw new InvalidInvite();
                  }
                : undefined,
              ref ?? null,
            );
          } catch (err) {
            if (err instanceof InvalidInvite) return c.json({ error: 'invalid_invite' }, 400);
            if (err instanceof SetupRefused)
              return err.reason === 'invalid_invite'
                ? c.json({ error: 'invalid_invite' }, 400)
                : c.json({ error: 'signup_disabled' }, 403);
            throw err;
          }
          if (!userId) return c.json({ error: 'email_taken' }, 409);
          const token = await createSession(
            sql,
            userId,
            c.req.header('user-agent') ?? null,
            fromExtension(c.req.header('origin')),
          );
          return c.json(
            { ...sessionAnswer(c, token, app, secure), device: newLoginDevice(email) },
            200,
          );
        },
      )

      // What the login keys are derived with, before login (core deriveAllLoginKeys): the account's
      // parameters, and whether its hash may still be from todo's labels. An unknown email gets
      // what a new account would, so asking doesn't tell much more than sign-up does.
      .post(
        '/auth/password/params',
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', LoginParamsRequestSchema),
        async (c) => {
          const ip = clientIp(c);
          if (ip && !(await paramsAsked.take(ip)))
            return c.json({ error: 'too_many_attempts' }, 429);
          const user = await findPasswordUser(sql, c.req.valid('json').email);
          c.header('cache-control', 'no-store');
          return c.json<LoginParams>(
            user?.passwordHash
              ? { kdf: user.loginKdf, labels: user.labels === 2 ? 2 : 1 }
              : { kdf: DEFAULT_KDF, labels: 2 },
            200,
          );
        },
      )

      // Sign-up, step 1 (nLGOWYoo): a code to the address, before any account exists. An address
      // that has a password account gets a "you already have an account" mail instead, and the
      // same answer, so this doesn't tell who has an account. 404 without email (no codes then).
      .post(
        '/auth/signup/code',
        bodyLimit({ maxSize: 4096 }),
        vValidator(
          'json',
          v.object({
            email: EmailSchema,
            locale: v.optional(LocaleSchema),
            invite: v.optional(InviteTokenSchema),
          }),
        ),
        async (c) => {
          const { email, locale, invite } = c.req.valid('json');
          if (!proves || !mail) return c.json({ error: 'no_mail' }, 404);
          if ((!passwordSignup && !invite) || (await needsSetup(invite)))
            return c.json({ error: 'signup_disabled' }, 403);
          if (invite && !(await previewJoin(invite)))
            return c.json({ error: 'invalid_invite' }, 400);
          const ip = clientIp(c);
          if (
            (ip && !(await perIp.take(ip))) ||
            !(await codeMails.take(email)) ||
            !(await takeAuthMail())
          )
            return c.json({ error: 'too_many_attempts' }, 429);
          const lang = locale ?? 'en';
          // After the answer (setImmediate): how long storing a code and building and sending a
          // mail take shouldn't tell whether the account exists. Both ways only look it up first.
          const exists = !!(await findPasswordUser(sql, email));
          setImmediate(
            () =>
              void (
                exists
                  ? emailHaveAccount(mail, config.appUrl, email, lang)
                  : createEmailCode(sql, 'signup', email, null).then((code) =>
                      emailCode(mail, config.appUrl, email, code, 'signup', lang),
                    )
              ).catch((err: unknown) =>
                console.warn(
                  `${exists ? 'have-account' : 'code'} email failed:`,
                  (err as Error).message,
                ),
              ),
          );
          return c.body(null, 204);
        },
      )
      // Sign-up, step 2: whether the code is right, before the password is asked for. Leaves it
      // for the sign-up itself (a wrong one counts a try).
      .post(
        '/auth/signup/code/check',
        bodyLimit({ maxSize: 1024 }),
        vValidator(
          'json',
          v.object({ email: EmailSchema, code: v.pipe(v.string(), v.maxLength(16)) }),
        ),
        async (c) => {
          const { email, code } = c.req.valid('json');
          const checked = await checkEmailCode(sql, 'signup', email, null, code, false);
          return checked === 'ok' ? c.body(null, 204) : c.json({ error: `${checked}_code` }, 400);
        },
      )
      // A code to prove an address for a signed-in account (nLGOWYoo): the new address of an
      // email change (password accounts), or the address the account has, to confirm it
      // (QTz8rUC7).
      .post(
        '/auth/email/code',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 4096 }),
        vValidator(
          'json',
          v.object({
            purpose: v.picklist(['change', 'confirm']),
            email: v.optional(EmailSchema),
            locale: v.optional(LocaleSchema),
          }),
        ),
        async (c) => {
          const { purpose, locale } = c.req.valid('json');
          const user = c.var.user;
          if (!proves || !mail) return c.json({ error: 'no_mail' }, 404);
          const email =
            purpose === 'change' ? c.req.valid('json').email : user.email?.toLowerCase();
          if (!email) return c.json({ error: 'no_email' }, 400);
          if (purpose === 'confirm') {
            const [row] = await sql<{ verified: boolean }[]>`
              select email_verified as verified from users where id = ${user.id}`;
            if (row?.verified) return c.json({ error: 'already_verified' }, 409);
          }
          if (purpose === 'change' && !user.hasPassword)
            return c.json({ error: 'no_password' }, 400);
          if (purpose === 'change' && email === user.email?.toLowerCase())
            return c.json({ error: 'same_email' }, 400);
          // The limits first: the answer below says whether the address has a password account,
          // so a signed-in account mustn't ask it of more addresses than it may mail (yHxA385P).
          // Not the server-wide cap: these are counted per account already, and a flood of
          // sign-ups mustn't keep people from confirming their own address.
          const limit = purpose === 'confirm' ? confirmMails : codeMails;
          if (!(await limit.take(`user:${user.id}`)) || !(await limit.take(email)))
            return c.json({ error: 'too_many_attempts' }, 429);
          // Confirming doesn't make the address a login: another account may sign in with it.
          const taken = purpose !== 'confirm' && (await findPasswordUser(sql, email));
          if (taken && taken.id !== user.id) return c.json({ error: 'email_taken' }, 409);
          const code = await createEmailCode(sql, purpose, email, user.id);
          void emailCode(mail, config.appUrl, email, code, purpose, locale ?? 'en').catch(
            (err: unknown) => console.warn('code email failed:', (err as Error).message),
          );
          return c.body(null, 204);
        },
      )

      .post(
        '/auth/password/login',
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', PasswordLoginSchema),
        async (c) => {
          const { email, password, oldPassword, app, device } = c.req.valid('json');
          const ip = clientIp(c) ?? 'unknown';
          const pair = `${ip}|${email}`;
          // Counted before argon2 runs (each take counts first, then checks): concurrent requests
          // can't all get past the check before the first failure lands. A success gives it back.
          // A device that signed in to the address before counts its failures per device token
          // instead of per address, so failures from elsewhere can't lock its owner out
          // (login-devices.ts).
          const known = isLoginDevice(email, device);
          const limits: [LoginThrottle, string][] = [
            [throttle, pair],
            [ipFailures, ip],
            known && device ? [deviceFailures, device] : [emailFailures, email],
          ];
          const taken = await Promise.all(limits.map(([t, key]) => t.take(key)));
          const refund = () =>
            Promise.all(limits.map(([t, key], i) => (taken[i] ? t.refund(key) : undefined)));
          if (taken.includes(false)) {
            await refund();
            return c.json({ error: 'too_many_attempts' }, 429);
          }
          const user = await findPasswordUser(sql, email);
          // A wrong email takes as long as a wrong password.
          const ok = await argon2Slots.run(async () =>
            verifyLogin(user?.passwordHash ?? (await dummyHash()), password, oldPassword),
          );
          if (ok === undefined) {
            await refund();
            return busy(c);
          }
          if (!user?.passwordHash || !ok) return c.json({ error: 'invalid_credentials' }, 401);
          if (ok === 'old') await upgradeLogin(user.id, user.passwordHash, password);
          await refund();
          await throttle.succeed(pair);
          // Two-step sign-in on (nLGOWYoo): no session yet, the code comes first (POST
          // /auth/two-step with this token).
          // The password was right: this device gets a token for the address either way.
          const fresh = known && device ? device : newLoginDevice(email);
          if (await twoStepOn(sql, user.id))
            return c.json({ twoStep: await createChallenge(sql, user.id), device: fresh }, 200);
          const token = await createSession(
            sql,
            user.id,
            c.req.header('user-agent') ?? null,
            fromExtension(c.req.header('origin')),
          );
          return c.json({ ...sessionAnswer(c, token, app, secure), device: fresh }, 200);
        },
      )

      // The login's second step with two-step sign-in on: the authenticator's code (or a backup
      // code) for the token the password login answered with. Five wrong codes per token, then
      // it starts with the password again; wrong codes count against the address as well.
      .post(
        '/auth/two-step',
        bodyLimit({ maxSize: 1024 }),
        vValidator(
          'json',
          v.object({
            challenge: v.pipe(v.string(), v.maxLength(64)),
            code: TwoStepCodeSchema,
            app: v.optional(v.boolean()),
          }),
        ),
        async (c) => {
          const { challenge, code, app } = c.req.valid('json');
          const ip = clientIp(c) ?? 'unknown';
          if (!(await ipFailures.take(ip))) return c.json({ error: 'too_many_attempts' }, 429);
          const answer = await answerChallenge(sql, challenge, code, (id) => codeFailures.take(id));
          if (answer === 'too_many') return c.json({ error: 'too_many_attempts' }, 429);
          if (answer === 'expired') return c.json({ error: 'expired' }, 400);
          if (answer === 'wrong') return c.json({ error: 'wrong_code' }, 400);
          await ipFailures.refund(ip);
          await codeFailures.succeed(answer.userId);
          const token = await createSession(
            sql,
            answer.userId,
            c.req.header('user-agent') ?? null,
            fromExtension(c.req.header('origin')),
          );
          return c.json(
            {
              ...sessionAnswer(c, token, app, secure),
              ...(answer.with === 'backup'
                ? { backupLeft: (await twoStepState(sql, answer.userId)).backupCodes }
                : {}),
            },
            200,
          );
        },
      )

      // Emails a reset link. Always the same answer, so it doesn't tell which emails have accounts.
      .post(
        '/auth/password/forgot',
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', ForgotPasswordSchema),
        async (c) => {
          if (!resetOn || !mail) return c.json({ error: 'unavailable' }, 404);
          const { email, locale } = c.req.valid('json');
          const ip = clientIp(c);
          if (
            (ip && !(await perIp.take(ip))) ||
            !(await resetMails.take(email)) ||
            !(await takeAuthMail())
          )
            return c.json({ error: 'too_many_attempts' }, 429);
          // The same awaited work whether the account exists or not (yHxA385P).
          const token = await createPasswordReset(sql, email);
          // After the answer (setImmediate): how long building and sending the mail takes
          // shouldn't tell whether the account exists.
          if (token)
            setImmediate(
              () =>
                void emailPasswordReset(mail, config.appUrl, email, token, locale ?? 'en').catch(
                  (err: unknown) => console.warn('reset email failed:', (err as Error).message),
                ),
            );
          return c.body(null, 204);
        },
      )

      // What a reset link's page needs before the new password: whether there's data to keep and
      // the key blob's recovery slot to open it with (docs/decisions.md). Never the
      // login slot: whoever has the email would get the old password to guess at offline. The
      // sharing public key checks that a passkey's master key is this account's. The token stays.
      .post(
        '/auth/password/reset/check',
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', ResetTokenSchema),
        async (c) => {
          const ip = clientIp(c);
          if (ip && !(await resetPeeks.take(ip)))
            return c.json({ error: 'too_many_attempts' }, 429);
          const { token, email } = c.req.valid('json');
          const userId = await peekPasswordReset(sql, token, email);
          if (!userId) return c.json({ error: 'invalid_token' }, 400);
          return c.json<ResetCheck>(await resetCheck(userId), 200);
        },
      )

      // Sets a new password with a reset link's token and logs in. Ends all sessions, revokes API
      // keys, signs out agents and removes passkeys but the one that opened the data here
      // (revokeWaysIn; the answer says how many, for the app to tell). An account with data sends
      // its master key wrapped with the new password (opened with the recovery key or a passkey),
      // or starts over with an empty account; nothing else is accepted, so a reset can't lock the
      // data away by accident.
      .post(
        '/auth/password/reset',
        bodyLimit({ maxSize: 24 * 1024 }),
        vValidator('json', ResetPasswordSchema),
        async (c) => {
          const { token, email, password, kdf, keys, startOver, app, code, passkey } =
            c.req.valid('json');
          if ((keys && startOver) || !slotFits(keys, kdf))
            return c.json({ error: 'invalid_request' }, 400);
          const peeked = await peekPasswordReset(sql, token, email);
          if (!peeked) return c.json({ error: 'invalid_token' }, 400);
          const { keys: stored, twoStep } = await resetCheck(peeked);
          // Refused before the token is used up, so the page can still ask.
          if (stored && !keys && !startOver) return c.json({ error: 'keys_required' }, 400);
          if (!stored && keys) return c.json({ error: 'keys_changed' }, 409);
          // The app copies the recovery slot unchanged (it opened it, or a passkey did): a new
          // one would let whoever has the link alone destroy the recovery key's copy.
          if (keys && stored && !sameSlot(keys.blob.recovery, stored.recovery))
            return c.json({ error: 'invalid_request' }, 400);
          // With two-step sign-in on, the mailbox alone doesn't get in (decision 1 A): its code (or
          // a backup code) too, before the token is used up, so a wrong one can be typed again.
          if (twoStep) {
            if (!code) return c.json({ error: 'code_required' }, 400);
            if (!(await codeFailures.take(peeked)))
              return c.json({ error: 'too_many_attempts' }, 429);
            if (!(await checkCode(sql, peeked, code))) return c.json({ error: 'wrong_code' }, 400);
            await codeFailures.succeed(peeked);
          }
          const release = await argon2Slots.acquire();
          if (!release) return busy(c);
          let userId: string | undefined;
          let hash: string;
          let revoked = { apiKeys: 0, agents: 0, passkeys: 0 };
          try {
            // The token is used up only once there's a slot to hash the new password in.
            userId = await takePasswordReset(sql, token, email);
            if (!userId) return c.json({ error: 'invalid_token' }, 400);
            hash = await hashPassword(password);
          } finally {
            release();
          }
          if (startOver && stored) {
            const deleted = await deleteAccount(sql, config.files, userId, [], {
              restart: { hash, kdf: kdf ?? null },
            });
            if (typeof deleted === 'string') return c.json({ error: deleted }, 409);
            feed.notify(deleted.notify, undefined, userId);
            userId = deleted.restartedAs!;
          } else if (!(await setPassword(sql, userId, hash, kdf ?? null, undefined, keys))) {
            // Another device changed the keys since the page asked: the link is used up.
            return c.json({ error: 'keys_changed' }, 409);
          } else revoked = await revokeWaysIn(sql, userId, { keep: keys ? passkey : undefined });
          // The link came by email, so the address is theirs.
          await markEmailVerified(sql, userId);
          const session = await createSession(
            sql,
            userId,
            c.req.header('user-agent') ?? null,
            fromExtension(c.req.header('origin')),
          );
          return c.json(
            {
              ...sessionAnswer(c, session, app, secure),
              ...(revoked.apiKeys || revoked.agents || revoked.passkeys ? { revoked } : {}),
            },
            200,
          );
        },
      )

      // Ends the user's other sessions: a changed password should lock out whoever knew the old one.
      .post(
        '/auth/password/change',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 24 * 1024 }),
        vValidator('json', ChangePasswordSchema),
        async (c) => {
          const { current, oldCurrent, password, kdf, keys } = c.req.valid('json');
          if (!slotFits(keys, kdf)) return c.json({ error: 'invalid_request' }, 400);
          const hash = await getPasswordHash(sql, c.var.user.id);
          if (!hash) return c.json({ error: 'no_password' }, 400);
          const key = `change:${c.var.user.id}`;
          if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
          const ok = await argon2Slots.run(() => verifyLogin(hash, current, oldCurrent));
          if (ok === undefined) {
            await throttle.refund(key);
            return busy(c);
          }
          if (!ok) return c.json({ error: 'invalid_credentials' }, 401);
          await throttle.succeed(key);
          const newHash = await argon2Slots.run(() => hashPassword(password));
          if (!newHash) return busy(c);
          const saved = await setPassword(
            sql,
            c.var.user.id,
            newHash,
            kdf ?? null,
            c.var.sessionId,
            keys,
          );
          if (!saved) return c.json({ error: 'conflict' }, 409);
          await markAuthed(sql, c.var.sessionId);
          return c.body(null, 204);
        },
      )

      // The same password on stronger parameters (VlX9EYBc): the app logged in with the account's
      // current ones, derived the keys again with DEFAULT_KDF (or its device's fallback) and sends
      // the new authKey with the login slot wrapped again, in one request, so the hash and the slot
      // never disagree. The old hash is gone at once: older apps get "wrong password" until they
      // update. Sessions stay (it's the same password); the current authKey proves it, like a
      // password change.
      .post(
        '/auth/password/strengthen',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 24 * 1024 }),
        vValidator('json', StrengthenPasswordSchema),
        async (c) => {
          const { current, oldCurrent, password, kdf, keys } = c.req.valid('json');
          if (keys && (!('login' in keys.blob.passphrase) || !slotFits(keys, kdf)))
            return c.json({ error: 'invalid_request' }, 400);
          const hash = await getPasswordHash(sql, c.var.user.id);
          if (!hash) return c.json({ error: 'no_password' }, 400);
          const key = `change:${c.var.user.id}`;
          if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
          const ok = await argon2Slots.run(() => verifyLogin(hash, current, oldCurrent));
          if (ok === undefined) {
            await throttle.refund(key);
            return busy(c);
          }
          if (!ok) return c.json({ error: 'invalid_credentials' }, 401);
          await throttle.succeed(key);
          const newHash = await argon2Slots.run(() => hashPassword(password));
          if (!newHash) return busy(c);
          if (!(await strengthenPassword(sql, c.var.user.id, hash, newHash, kdf, keys)))
            return c.json({ error: 'conflict' }, 409);
          return c.body(null, 204);
        },
      )

      // Changes a password account's email (nLGOWYoo). The password itself, not a recent sign-in:
      // the address is how the account is found again (password reset); and the code mailed to
      // the new address (POST /auth/email/code). `password` and `keys` are the login derived
      // from the new address (the email is the login salt). The old address hears of it.
      .post(
        '/auth/email/change',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 24 * 1024 }),
        vValidator('json', ChangeEmailSchema),
        async (c) => {
          const { email, current, oldCurrent, password, kdf, keys, locale, code } =
            c.req.valid('json');
          if (!slotFits(keys, kdf)) return c.json({ error: 'invalid_request' }, 400);
          const user = c.var.user;
          const hash = await getPasswordHash(sql, user.id);
          if (!hash) return c.json({ error: 'no_password' }, 400);
          if (email === user.email?.toLowerCase()) return c.json({ error: 'same_email' }, 400);
          if (proves && !code) return c.json({ error: 'code_required' }, 400);
          const key = `change:${user.id}`;
          if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
          const ok = await argon2Slots.run(() => verifyLogin(hash, current, oldCurrent));
          if (ok === undefined) {
            await throttle.refund(key);
            return busy(c);
          }
          if (!ok) return c.json({ error: 'invalid_credentials' }, 401);
          await throttle.succeed(key);
          // After the password, so a typo there doesn't use up a try of the code.
          if (proves) {
            const checked = await checkEmailCode(sql, 'change', email, user.id, code!, true);
            if (checked !== 'ok') return c.json({ error: `${checked}_code` }, 400);
          }
          const passwordHash = await argon2Slots.run(() => hashPassword(password));
          if (!passwordHash) return busy(c);
          const [row] = await sql<{ verified: boolean }[]>`
            select email_verified as verified from users where id = ${user.id}`;
          const done = await replaceEmail(
            sql,
            user.id,
            email,
            { passwordHash, kdf: kdf ?? null, ...(keys ? { keys } : {}) },
            true,
          );
          if (done !== true) return c.json({ error: done }, 409);
          // Only a confirmed old address hears of it: an unconfirmed one may be a typo, someone
          // else's.
          if (mail && row?.verified && user.email)
            void emailChanged(mail, config.appUrl, user.email, email, locale ?? 'en').catch(
              (err: unknown) =>
                console.warn('email changed notice failed:', (err as Error).message),
            );
          await markAuthed(sql, c.var.sessionId);
          return c.body(null, 204);
        },
      )

      // Checks the password without changing anything: before the app wraps the data's key with
      // it (setting up after a reload), so a typo can't lock the data away. Also re-authenticates
      // the session (requireRecentAuth) before adding a sign-in method or replacing the key blob.
      // People only: it shares the password change's throttle, which a leaked key mustn't lock.
      .post(
        '/auth/password/verify',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 4096 }),
        vValidator(
          'json',
          v.object({
            password: v.pipe(v.string(), v.maxLength(1024)),
            oldPassword: v.optional(v.pipe(v.string(), v.maxLength(1024))),
          }),
        ),
        async (c) => {
          const hash = await getPasswordHash(sql, c.var.user.id);
          if (!hash) return c.json({ error: 'no_password' }, 400);
          const key = `change:${c.var.user.id}`;
          if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
          const { password, oldPassword } = c.req.valid('json');
          const ok = await argon2Slots.run(() => verifyLogin(hash, password, oldPassword));
          if (ok === undefined) {
            await throttle.refund(key);
            return busy(c);
          }
          if (!ok) return c.json({ error: 'invalid_credentials' }, 401);
          if (ok === 'old') await upgradeLogin(c.var.user.id, hash, password);
          await throttle.succeed(key);
          await markAuthed(sql, c.var.sessionId);
          return c.body(null, 204);
        },
      )

      // The join page: who invited, and to which address (pre-fills the form). 404 when it's no
      // longer valid, without saying why. The token goes in the body, so it never lands in an
      // access log (whoever reads one could sign up with it first).
      .post('/auth/invitation', vValidator('json', InvitationPeekSchema), async (c) => {
        const ip = clientIp(c);
        if (ip && !(await invitePeeks.take(ip))) return c.json({ error: 'too_many_attempts' }, 429);
        const preview = await previewJoin(c.req.valid('json').token);
        return preview ? c.json(preview, 200) : c.json({ error: 'not_found' }, 404);
      })

      // The join page on Android, on a server whose app is on Google Play: a one-time handle for
      // the invitation, for the Play link's referrer (join-handles.ts). Only for a link that works
      // now, and in the body like the peek above. (Without Play it's just never asked for.)
      .post('/auth/invitation/handle', vValidator('json', InvitationPeekSchema), async (c) => {
        const ip = clientIp(c);
        if (ip && !(await joinHandles.take(ip))) return c.json({ error: 'too_many_attempts' }, 429);
        const { token } = c.req.valid('json');
        if (!(await previewJoin(token))) return c.json({ error: 'not_found' }, 404);
        return c.json({ handle: await createJoinHandle(sql, token) }, 200);
      })

      // The app Play installed, on its first start: the invitation's token for the handle in its
      // install referrer, once. 404 when it's unknown, used or expired.
      .post('/auth/invitation/claim', vValidator('json', JoinHandleSchema), async (c) => {
        const ip = clientIp(c);
        if (ip && !(await joinHandles.take(ip))) return c.json({ error: 'too_many_attempts' }, 429);
        const token = await claimJoinHandle(sql, c.req.valid('json').handle);
        return token ? c.json({ token }, 200) : c.json({ error: 'not_found' }, 404);
      })

      // Confirms the account's address with the code mailed to it (QTz8rUC7). The code is the
      // account's own (email_codes.user_id): the address's owner can't confirm it for someone who
      // signed up with it by clicking something, they'd have to hand them the code.
      .post(
        '/auth/email/confirm',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', v.object({ code: v.pipe(v.string(), v.maxLength(16)) })),
        async (c) => {
          const user = c.var.user;
          const email = user.email?.toLowerCase();
          if (!email) return c.json({ error: 'no_email' }, 400);
          const checked = await checkEmailCode(
            sql,
            'confirm',
            email,
            user.id,
            c.req.valid('json').code,
            true,
          );
          if (checked !== 'ok') return c.json({ error: `${checked}_code` }, 400);
          // The address it was mailed to, still the account's (it may have changed since).
          const [row] = await sql`
            update users set email_verified = true
            where id = ${user.id} and email_hmac = ${emailLookup(email)} returning id`;
          if (!row) return c.json({ error: 'expired_code' }, 400);
          // Whoever invited this address to a list (pending shares): their apps send it now.
          feed.notify(await pendingInviters(sql, user.id, discoveryOn(config, mail)));
          return c.body(null, 204);
        },
      )

      // Where the browser extension's login ends; the extension takes the code from the URL and
      // closes the tab. In case it doesn't, the page says what happened.
      .get('/auth/app-done', (c) =>
        c.html(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ensydo</title><p style="font:16px system-ui;margin:3em;text-align:center">${
            c.req.query('code') ? 'Logged in. You can close this tab.' : 'Login failed.'
          }</p>`,
        ),
      )

      // Where the Android app's login ends with App Links (APP_LINK_CALLBACK): Android opens it
      // in the app. A browser shows this page when it didn't (Chrome leaves for an app only after
      // a tap; an APK signed with a key the asset links
      // don't name): a button hands the same URL to the app by its package name, so only the app
      // installed as com.ensydo.app gets the code.
      .get('/auth/app-callback', (c) => {
        const from = new URL(c.req.url).searchParams;
        const q = new URLSearchParams();
        for (const name of ['code', 'state', 'login_error']) {
          const value = from.get(name);
          if (value !== null) q.set(name, value);
        }
        const intent = `intent://${config.appUrl.host}${APP_LINK_CALLBACK}?${q}#Intent;scheme=https;package=${ANDROID_PACKAGE};end`;
        const done = q.has('code') ? 'Logged in.' : 'Login failed.';
        return c.html(
          html`<!doctype html><meta charset="utf-8" /><meta
              name="viewport"
              content="width=device-width"
            /><title>Ensydo</title>
            <div style="font:16px system-ui;margin:3em auto;max-width:24em;text-align:center">
              <p>${done}</p>
              <p>
                <a
                  href="${intent}"
                  style="display:inline-block;padding:.6em 1.2em;border-radius:.5em;background:#2563eb;color:#fff;text-decoration:none"
                  >Back to the app</a
                >
              </p>
            </div>`,
          200,
          { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
        );
      })

      // The Android app (or the desktop app, or the extension) signs in with the browser's
      // session (docs/architecture.md, "The app from the browser"): the app opened this browser at /app-signin with the hash of its
      // secret, and the signed-in user said yes. A new session goes to the app as a code in
      // the redirect, with a device link the browser seals the master key
      // to, for the key the app put in the page's fragment (never sent here).
      .post(
        '/auth/app-handoff',
        requireUser,
        requireHuman,
        vValidator('json', AppHandoffSchema),
        async (c) => {
          const { challenge, state, to, port } = c.req.valid('json');
          // The desktop app: only to its loopback port, and never from a phone's browser, where
          // any app may have asked (and listen on 127.0.0.1).
          if (to === 'desktop' && (!port || mobileBrowser(c.req.header('user-agent'))))
            return c.json({ error: 'bad_request' }, 400);
          const userId = c.var.user.id;
          // Handed on, not signed in: the app re-checks before sign-in changes. The extension's is
          // listed as the extension, not as this browser.
          const token = await createSession(
            sql,
            userId,
            c.req.header('user-agent') ?? null,
            to === 'extension',
            null,
            false,
          );
          const code = await createAppCode(sql, token, challenge, APP_CODE_TTL_MS);
          const link = await createLink(sql, userId);
          return c.json(
            { link, redirect: loginDone(`code=${code}&link=${link}`, to, state, port) },
            200,
          );
        },
      )

      // The Android app trades the one-time code from its login redirect, plus the secret whose
      // hash it sent at login, for its session token. A stolen code alone is useless.
      .post('/auth/app-token', vValidator('json', AppTokenSchema), async (c) => {
        const { code, verifier } = c.req.valid('json');
        const entry = await takeAppCode(sql, code);
        if (!entry) return c.json({ error: 'invalid_code' }, 400);
        const hash = createHash('sha256').update(verifier).digest();
        const expected = Buffer.from(entry.challenge, 'base64url');
        if (hash.length !== expected.length || !timingSafeEqual(hash, expected)) {
          return c.json({ error: 'invalid_code' }, 400);
        }
        return c.json({ token: entry.token }, 200);
      })

      .post('/auth/logout', async (c) => {
        const token = sessionToken(c);
        if (token) await deleteSession(sql, token);
        clearSessionCookie(c, secure);
        return c.body(null, 204);
      })
  );
}
