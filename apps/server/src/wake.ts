import { trace } from '@opentelemetry/api';
import type { WakeSubscription } from '@ensydo/core/protocol';
import { GoogleAuth } from 'google-auth-library';
import * as webpush from 'web-push';
import type { Sql } from './db';
import { blockedEndpoint, publicAgent, wasBlocked } from './outbound';
import { SEND_TIMEOUT_MS, vapidKeys } from './push';

/**
 * Wakes the Android app when its data changed elsewhere, so it runs its background sync at once
 * instead of within 15 minutes. A wake carries no content and no IDs: it only says "sync".
 * Transports: UnifiedPush (Web Push to the distributor's endpoint) and FCM (only with our own
 * Firebase key, FCM_SERVICE_ACCOUNT). See docs/architecture.md.
 */

/**
 * `high` only when a notification on the phone is likely soon: Android downgrades apps whose
 * high-priority pushes rarely end in one.
 */
export type Urgency = 'normal' | 'high';

export interface WakeTarget {
  session_id: string;
  user_id: string;
  transport: WakeSubscription['transport'];
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
}

/** Sends one wake. 'gone': the endpoint or token no longer exists. */
export type WakeSend = (target: WakeTarget, urgency: Urgency) => Promise<'ok' | 'gone'>;

/** Seconds a wake waits for an offline phone; later, its 15-minute sync has run anyway. */
const WAKE_TTL = 60 * 60;
/** What the app gets (UnifiedPush decrypts it; FCM data). */
const WAKE_PAYLOAD = { t: 'wake' };

/** An FCM service account (the Firebase console's JSON key). */
export interface FcmConfig {
  projectId: string;
  credentials: { client_email: string; private_key: string };
}

/** The FCM HTTP v1 API, signed in with the service account. */
export function fcmSender(fcm: FcmConfig): WakeSend {
  const auth = new GoogleAuth({
    credentials: fcm.credentials,
    scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
  });
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`;
  return async (target, urgency) => {
    const token = await auth.getAccessToken();
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: target.endpoint,
          data: WAKE_PAYLOAD,
          android: {
            priority: urgency === 'high' ? 'HIGH' : 'NORMAL',
            // A newer wake replaces one still waiting for the phone.
            collapse_key: 'sync',
            ttl: `${WAKE_TTL}s`,
          },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return 'ok';
    // The app was uninstalled (UNREGISTERED), the token belongs to another Firebase project
    // (SENDER_ID_MISMATCH), or isn't a token. Other errors (ours, FCM's) keep the subscription.
    const body = await res.text();
    if (
      res.status === 404 ||
      /UNREGISTERED|SENDER_ID_MISMATCH/.test(body) ||
      (res.status === 400 && /registration token/i.test(body))
    )
      return 'gone';
    throw new Error(`FCM answered ${res.status}`);
  };
}

/** UnifiedPush: plain Web Push to the distributor, encrypted to the device's keys. */
export function unifiedPushSender(sql: Sql, subject: string): WakeSend {
  let keys: Promise<{ publicKey: string; privateKey: string }> | undefined;
  const agent = publicAgent();
  return async (target, urgency) => {
    // Never into our own network (outbound.ts): such a subscription is dropped.
    if (blockedEndpoint(target.endpoint)) return 'gone';
    keys ??= vapidKeys(sql);
    const { publicKey, privateKey } = await keys;
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh!, auth: target.auth! } },
        JSON.stringify(WAKE_PAYLOAD),
        {
          vapidDetails: { subject, publicKey, privateKey },
          TTL: WAKE_TTL,
          urgency,
          topic: 'sync',
          timeout: SEND_TIMEOUT_MS,
          agent,
        },
      );
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410 || wasBlocked(err)) return 'gone';
      throw err;
    }
  };
}

/** Picks the transport's sender; FCM only where the server has its key. */
export function wakeSender(unifiedPush: WakeSend, fcm: WakeSend | undefined): WakeSend {
  return (target, urgency) => {
    if (target.transport === 'unifiedpush') return unifiedPush(target, urgency);
    if (fcm) return fcm(target, urgency);
    return Promise.resolve('gone');
  };
}

interface Pending {
  /** When the last wake went out */
  last: number;
  lastUrgency: Urgency;
  /** A trailing wake waiting for the debounce window, and its urgency so far */
  timer?: ReturnType<typeof setTimeout>;
  urgency?: Urgency;
}

const tracer = trace.getTracer('ensydo');

/**
 * Decides whom to wake and when: the first change wakes a device at once, more changes within
 * `debounceMs` become one trailing wake. A `high` wake doesn't wait behind a `normal` one.
 * Per process: the process that saw a change wakes for it (ChangeFeed.onChange), so with several
 * instances a burst spread over them can send a few more wakes than one would.
 */
export class Waker {
  private pending = new Map<string, Pending>();

  constructor(
    private readonly sql: Sql,
    private readonly send: WakeSend | undefined,
    private readonly debounceMs = 30_000,
  ) {}

  /**
   * Something changed for these users. `except`: the session that made the change. `by`: the
   * user who made it; a change by someone else (a shared list) is `high`, it may end in a notice.
   * Resolves once the wakes that go out at once are delivered (trailing ones come later).
   */
  async changed(
    userIds: Iterable<string>,
    o: { except?: string; by?: string; urgency?: Urgency } = {},
  ): Promise<void> {
    if (!this.send) return;
    const users = [...new Set(userIds)];
    if (!users.length) return;
    const targets = await this.sql<WakeTarget[]>`
      select session_id, user_id, transport, endpoint, p256dh, auth
      from wake_subscriptions where user_id in ${this.sql(users)}`;
    const sent: Promise<void>[] = [];
    for (const t of targets) {
      if (t.session_id === o.except) continue;
      const urgency = o.urgency ?? (o.by && t.user_id !== o.by ? 'high' : 'normal');
      const now = this.schedule(t, urgency);
      if (now) sent.push(now);
    }
    await Promise.all(sent);
  }

  /** The delivery when the wake goes out at once. */
  private schedule(t: WakeTarget, urgency: Urgency): Promise<void> | undefined {
    const now = Date.now();
    const p = this.pending.get(t.session_id);
    if (!p || now - p.last >= this.debounceMs || (urgency === 'high' && p.lastUrgency !== 'high')) {
      if (p?.timer) clearTimeout(p.timer);
      this.pending.set(t.session_id, { last: now, lastUrgency: urgency });
      this.prune(now);
      return this.deliver(t, urgency);
    }
    p.urgency = p.urgency === 'high' || urgency === 'high' ? 'high' : 'normal';
    p.timer ??= setTimeout(
      () => {
        const u = p.urgency ?? 'normal';
        this.pending.set(t.session_id, { last: Date.now(), lastUrgency: u });
        void this.deliver(t, u);
      },
      p.last + this.debounceMs - now,
    );
  }

  /** Forgets devices whose window has passed (a session per device, so it stays small). */
  private prune(now: number) {
    if (this.pending.size < 1000) return;
    for (const [id, p] of this.pending)
      if (!p.timer && now - p.last >= this.debounceMs) this.pending.delete(id);
  }

  private async deliver(t: WakeTarget, urgency: Urgency) {
    await tracer.startActiveSpan('wake', async (span) => {
      span.setAttributes({ 'ensydo.wake.transport': t.transport, 'ensydo.wake.urgency': urgency });
      try {
        const result = await this.send!(t, urgency);
        span.setAttribute('ensydo.wake.result', result);
        if (result === 'gone') {
          await this.sql`
            delete from wake_subscriptions
            where session_id = ${t.session_id} and endpoint = ${t.endpoint}`;
        }
      } catch (err) {
        // Not the endpoint or token: they're capabilities. The 15-minute sync still runs.
        // E.g. ntfy's 507 while no subscriber was connected for that endpoint yet.
        const status = (err as { statusCode?: number }).statusCode;
        span.setAttribute('ensydo.wake.result', status ? `error ${status}` : 'error');
        console.warn(
          `wake failed (${t.transport}${status ? ` ${status}` : ''}):`,
          (err as Error).message,
        );
      } finally {
        span.end();
      }
    });
  }

  /** Stops trailing wakes (shutdown, tests). */
  stop() {
    for (const p of this.pending.values()) if (p.timer) clearTimeout(p.timer);
    this.pending.clear();
  }
}

export async function saveWakeSubscription(
  sql: Sql,
  userId: string,
  sessionId: string,
  s: WakeSubscription,
) {
  const endpoint = s.transport === 'fcm' ? s.token : s.endpoint;
  const p256dh = s.transport === 'unifiedpush' ? s.keys.p256dh : null;
  const auth = s.transport === 'unifiedpush' ? s.keys.auth : null;
  await sql`
    insert into wake_subscriptions (session_id, user_id, transport, endpoint, p256dh, auth)
    values (${sessionId}, ${userId}, ${s.transport}, ${endpoint}, ${p256dh}, ${auth})
    on conflict (session_id) do update set transport = excluded.transport,
      endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
      updated_at = now()`;
}

export async function deleteWakeSubscription(sql: Sql, sessionId: string) {
  await sql`delete from wake_subscriptions where session_id = ${sessionId}`;
}

export async function wakeTransport(sql: Sql, sessionId: string) {
  const [row] = await sql<{ transport: WakeSubscription['transport'] }[]>`
    select transport from wake_subscriptions where session_id = ${sessionId}`;
  return row?.transport ?? null;
}
