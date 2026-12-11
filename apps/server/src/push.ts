import type {
  PushSubscriptionJson,
  ReminderPushData,
  ScheduledReminder,
} from '@ensydo/core/protocol';
import * as webpush from 'web-push';
import type { Sql } from './db';
import { blockedEndpoint, publicAgent, wasBlocked } from './outbound';
import { pool } from './pool';

/** Sends one Web Push message. Resolves to 'gone' when the subscription no longer exists. */
export type PushSender = (
  subscription: PushSubscriptionJson,
  payload: string,
) => Promise<'ok' | 'gone'>;

/** Reminders older than this when the scheduler sees them are dropped, not sent late. */
const MAX_LATENESS_MS = 60 * 60 * 1000;

/**
 * How long one push may take. web-push sets no timeout of its own, and a push service that
 * accepts the connection and then goes quiet would otherwise hold up every reminder.
 */
export const SEND_TIMEOUT_MS = 10_000;

/** Pushes in flight at once within a tick. */
export const SEND_CONCURRENCY = 32;

/** Reminders claimed per query; a tick claims batches until one comes back short. */
export const CLAIM_BATCH = 500;

/** The VAPID key pair, generated and stored on first use. */
export async function vapidKeys(sql: Sql): Promise<{ publicKey: string; privateKey: string }> {
  const [row] = await sql<{ value: string }[]>`select value from server_keys where name = 'vapid'`;
  if (row) return JSON.parse(row.value) as { publicKey: string; privateKey: string };
  const keys = webpush.generateVAPIDKeys();
  await sql`
    insert into server_keys (name, value) values ('vapid', ${JSON.stringify(keys)})
    on conflict (name) do nothing`;
  // Another process may have won the race; use whatever is stored.
  return vapidKeys(sql);
}

/** Sends through the browser vendors' push services, signed with our VAPID key. */
export function webPushSender(sql: Sql, subject: string): PushSender {
  let keys: Promise<{ publicKey: string; privateKey: string }> | undefined;
  const agent = publicAgent();
  return async (subscription, payload) => {
    // Never into our own network (outbound.ts): such a subscription is dropped.
    if (blockedEndpoint(subscription.endpoint)) return 'gone';
    keys ??= vapidKeys(sql);
    const { publicKey, privateKey } = await keys;
    try {
      await webpush.sendNotification(subscription, payload, {
        vapidDetails: { subject, publicKey, privateKey },
        TTL: 60 * 60,
        urgency: 'high',
        timeout: SEND_TIMEOUT_MS,
        agent,
      });
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410 || wasBlocked(err)) return 'gone';
      throw err;
    }
  };
}

export async function saveSubscription(
  sql: Sql,
  userId: string,
  sessionId: string,
  s: PushSubscriptionJson,
) {
  await sql`
    insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
    values (${s.endpoint}, ${sessionId}, ${userId}, ${s.keys.p256dh}, ${s.keys.auth})
    on conflict (endpoint) do update set session_id = excluded.session_id,
      user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
}

export async function deleteSubscription(sql: Sql, sessionId: string) {
  await sql`delete from push_subscriptions where session_id = ${sessionId}`;
}

export async function hasSubscription(sql: Sql, sessionId: string): Promise<boolean> {
  const rows = await sql`select 1 from push_subscriptions where session_id = ${sessionId}`;
  return rows.length > 0;
}

/** A due reminder: its token. */
export interface DueReminder {
  user_id: string;
  token: string;
  fire_at: Date;
}

/** A user's upcoming reminders, as their clients uploaded them. */
export async function listReminders(sql: Sql, userId: string): Promise<ScheduledReminder[]> {
  return sql<ScheduledReminder[]>`
    select token, to_char(fire_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as fire_at
    from reminders where user_id = ${userId} and sent_at is null
    order by fire_at, token`;
}

/**
 * Replaces the user's scheduled reminders. Reminders that stay keep their sent state, so a
 * reminder that already fired doesn't fire again. Due reminders the scheduler hasn't sent yet
 * stay even when the upload leaves them out: the client uploads only future ones, so an upload
 * between a reminder's fire time and the next tick would otherwise drop it unsent (fire times
 * are part of the tokens, so a kept row can't duplicate an uploaded one). External calendars'
 * event reminders (Rv6Ratd8) are a slot of their own: `events` replaces them, and without it
 * they stay. Returns the fire times that are new.
 */
export async function putReminders(
  sql: Sql,
  userId: string,
  reminders: ScheduledReminder[],
  events?: ScheduledReminder[],
): Promise<Date[]> {
  return sql.begin(async (tx) => {
    const out: Date[] = [];
    const slots: [ScheduledReminder[], boolean][] = [[reminders, false]];
    if (events) slots.push([events, true]);
    for (const [rows, event] of slots) {
      // Arrays through unnest rather than a temporary table: one of those per PUT bloats the
      // catalog.
      const tokens = rows.map((r) => r.token);
      const fireAts = rows.map((r) => r.fire_at);
      await tx`
        delete from reminders r where r.user_id = ${userId} and r.event = ${event}::boolean
          and (r.sent_at is not null or r.fire_at > now()) and not exists (
          select 1 from unnest(${tokens}::text[], ${fireAts}::timestamptz[]) i (token, fire_at)
          where i.token = r.token and i.fire_at = r.fire_at)`;
      const inserted = await tx<{ fire_at: Date }[]>`
        insert into reminders (user_id, token, fire_at, event)
        select distinct ${userId}::uuid, token, fire_at, ${event}::boolean
        from unnest(${tokens}::text[], ${fireAts}::timestamptz[]) i (token, fire_at)
        on conflict do nothing
        returning fire_at`;
      out.push(...inserted.map((r) => r.fire_at));
    }
    return out;
  });
}

/** Rejects when `p` takes longer than `ms`: a guard behind the senders' own timeouts. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * Sends reminders that are due. Each is claimed once (at most once delivery): a crash between
 * claiming and sending loses that reminder rather than sending it twice. All that are due are
 * claimed in batches of `CLAIM_BATCH`, so a burst (everyone at 09:00, the backlog after a
 * restart) goes out in one tick rather than one batch per tick. Pushes go out a few at a time, each limited to `timeoutMs`, alongside the emails, so one slow push service or SMTP
 * server doesn't hold up the others. Returns how many reminders were claimed.
 */
export async function sendDueReminders(
  sql: Sql,
  send: PushSender,
  now = new Date(),
  email?: (due: DueReminder[]) => Promise<void>,
  timeoutMs = SEND_TIMEOUT_MS,
) {
  const due: DueReminder[] = [];
  for (;;) {
    const batch = await sql<DueReminder[]>`
      update reminders set sent_at = ${now}
      where (user_id, token, fire_at) in (
        select user_id, token, fire_at from reminders
        where sent_at is null and fire_at <= ${now}
        order by fire_at limit ${CLAIM_BATCH} for update skip locked)
      returning user_id, token, fire_at`;
    due.push(...batch);
    if (batch.length < CLAIM_BATCH) break;
  }
  const fresh = due.filter((r) => +now - +r.fire_at <= MAX_LATENESS_MS);
  if (fresh.length < due.length) {
    console.warn(`reminders: dropped ${due.length - fresh.length} more than an hour late`);
  }
  const users = [...new Set(fresh.map((r) => r.user_id))];
  if (users.length === 0) return due.length;
  const subs = await sql<{ endpoint: string; user_id: string; p256dh: string; auth: string }[]>`
    select endpoint, user_id, p256dh, auth from push_subscriptions where user_id in ${sql(users)}`;
  const pushes = fresh.flatMap((r) => {
    const payload: ReminderPushData = {
      type: 'reminder',
      userId: r.user_id,
      fireAt: r.fire_at.toISOString(),
      token: r.token,
    };
    return subs
      .filter((s) => s.user_id === r.user_id)
      .map((s) => async () => {
        const subscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
        try {
          if ((await within(send(subscription, JSON.stringify(payload)), timeoutMs)) === 'gone') {
            await sql`delete from push_subscriptions where endpoint = ${s.endpoint}`;
          }
        } catch (err) {
          // Don't log the endpoint: it's a capability URL.
          console.warn('push failed:', (err as Error).message);
        }
      });
  });
  const results = await Promise.allSettled([
    pool(pushes, SEND_CONCURRENCY),
    email ? email(fresh) : undefined,
  ]);
  for (const r of results)
    if (r.status === 'rejected')
      console.warn('reminder email failed:', (r.reason as Error).message);
  return due.length;
}

/**
 * Checks for due reminders every `intervalMs`. Returns a function that stops it and resolves
 * once a tick in flight has finished, so a shutdown doesn't drop reminders it already claimed.
 */
export function startReminderScheduler(
  sql: Sql,
  send: PushSender,
  intervalMs = 15_000,
  email?: (due: DueReminder[]) => Promise<void>,
  timeoutMs = SEND_TIMEOUT_MS,
) {
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = sendDueReminders(sql, send, new Date(), email, timeoutMs)
      .then(
        () => {},
        (err: unknown) => console.error('reminder scheduler:', (err as Error).message),
      )
      .finally(() => (running = undefined));
  }, intervalMs);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
