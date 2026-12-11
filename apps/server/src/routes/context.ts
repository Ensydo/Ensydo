import { vValidator } from '@hono/valibot-validator';
import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
import * as v from 'valibot';
import { findSession, recentlyAuthed, type Session, type User } from '../auth';
import { billingProviders, type BillingProviders } from '../billing-providers';
import type { Config } from '../config';
import type { Sql } from '../db';
import { ChangeFeed } from '../events';
import { clientIp, MemoryCounter, type Counter } from '../limits';
import type { MailSender } from '../mail';
import type { Telemetry } from '../telemetry';
import { readSessionCookie } from '../session-cookie';
import { Waker, type WakeSend } from '../wake';

/** What the route modules share (one per app). */
export interface RouteContext {
  config: Config;
  sql: Sql;
  mail: MailSender | undefined;
  telemetry: Telemetry | undefined;
  feed: ChangeFeed;
  /** Where login throttles and email limits count (Postgres in main.ts: all instances). */
  counter: Counter;
  /** Wakes sleeping Android apps (wake.ts); the feed calls it on every change. */
  waker: Waker;
  /** The app is served over https: cookies are `secure`. */
  secure: boolean;
  /** The session token: the web app's cookie, or the Android app's Bearer header. */
  sessionToken: (c: Context) => string | undefined;
  /**
   * The signed-in session, if any (what requireUser checks). Moves a session from the old cookie
   * name to the new one (session-cookie.ts).
   */
  currentSession: (c: Context) => Promise<{ token: string; session: Session } | undefined>;
  requireUser: ReturnType<typeof requireUserFor>;
  /**
   * After requireUser: refuses agents and sessions made with an API key (403), for what only a
   * person signed in themselves does (docs/decisions.md, "Agents", "API keys"): managing agents,
   * API keys, sign-in methods and devices, deleting the account.
   */
  requireHuman: typeof requireHuman;
  /**
   * After requireUser: refuses (403 `reauth_required`) unless the session proved its user within
   * REAUTH_MS, for adding sign-in methods and replacing the key blob. The client asks for the
   * password or a passkey (POST /session/reauth/*) and tries again.
   */
  requireRecentAuth: typeof requireRecentAuth;
  /** The client's address for rate limits, through the trusted proxies (limits.ts). */
  clientIp: (c: Context) => string | undefined;
  /** The payment providers billing is set up with (billing-providers.ts); empty without */
  providers: BillingProviders;
}

const requireUserFor = (
  telemetry: Telemetry | undefined,
  currentSession: RouteContext['currentSession'],
) =>
  createMiddleware<{
    Variables: {
      user: User;
      sessionId: string;
      token: string;
      apiKeyId: string | null;
      authedAt: Date | null;
    };
  }>(async (c, next) => {
    const found = await currentSession(c);
    if (!found) return c.json({ error: 'unauthenticated' }, 401);
    const { token, session } = found;
    telemetry?.identify(session.user);
    c.set('user', session.user);
    c.set('sessionId', session.id);
    c.set('token', token);
    c.set('apiKeyId', session.apiKeyId);
    c.set('authedAt', session.authedAt);
    await next();
  });

const requireHuman = createMiddleware<{
  Variables: { user: User; apiKeyId: string | null };
}>(async (c, next) => {
  if (c.var.user.agentOf) return c.json({ error: 'agent' }, 403);
  // A leaked key mustn't lock its person out or make itself permanent.
  if (c.var.apiKeyId) return c.json({ error: 'api_key' }, 403);
  await next();
});

const requireRecentAuth = createMiddleware<{
  Variables: { authedAt: Date | null };
}>(async (c, next) => {
  if (!recentlyAuthed({ authedAt: c.var.authedAt }))
    return c.json({ error: 'reauth_required' }, 403);
  await next();
});

export function createContext(deps: {
  config: Config;
  sql: Sql;
  mail: MailSender | undefined;
  telemetry: Telemetry | undefined;
  /** Sends wakes; unset: none (tests that don't look at them). */
  wake?: WakeSend;
  wakeDebounceMs?: number;
  feed?: ChangeFeed;
  counter?: Counter;
  /** Payment providers; unset: from config.billing */
  providers?: BillingProviders;
}): RouteContext {
  const secure = deps.config.appUrl.protocol === 'https:';
  const bearer = (c: Context) => {
    const auth = c.req.header('authorization');
    return auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : undefined;
  };
  const sessionToken = (c: Context) => bearer(c) ?? readSessionCookie(c, secure);
  const currentSession = async (c: Context) => {
    const token = sessionToken(c);
    const session = token ? await findSession(deps.sql, token) : undefined;
    if (!token || !session) return undefined;
    return { token, session };
  };
  const {
    wake,
    wakeDebounceMs,
    feed = new ChangeFeed(),
    counter = new MemoryCounter(),
    providers = billingProviders(deps.config.billing),
    ...rest
  } = deps;
  const waker = new Waker(deps.sql, wake, wakeDebounceMs);
  feed.onChange = (users, except, by) => {
    void waker.changed(users, { except, by }).catch((err: unknown) => {
      console.warn('wake failed:', (err as Error).message);
    });
  };
  return {
    ...rest,
    clientIp: (c: Context) => clientIp(c, deps.config.trustedProxies),
    feed,
    counter,
    providers,
    waker,
    secure,
    sessionToken,
    currentSession,
    requireUser: requireUserFor(deps.telemetry, currentSession),
    requireHuman,
    requireRecentAuth,
  };
}

/** Validates path parameters; an invalid one is a 404, like an unknown one. */
export const idParams = <S extends v.GenericSchema>(schema: S) =>
  vValidator('param', schema, (result, c) => {
    if (!result.success) return c.json({ error: 'not_found' as const }, 404);
  });

/** Emails are compared lower-cased. */
export const EmailSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.maxLength(254),
  v.email(),
);
export const LocaleSchema = v.picklist(['en', 'de']);
