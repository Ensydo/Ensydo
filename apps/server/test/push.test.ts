import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import {
  SYNC_PROTOCOL,
  type PushSubscriptionJson,
  type ReminderPushData,
} from '@ensydo/core/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  EMAIL_CONCURRENCY,
  emailReminders,
  REMINDER_EMAILS_PER_DAY,
  REMINDER_EMAILS_PER_HOUR,
} from '../src/mail';
import { MemoryCounter } from '../src/limits';
import {
  CLAIM_BATCH,
  SEND_CONCURRENCY,
  sendDueReminders,
  startReminderScheduler,
  webPushSender,
  type PushSender,
} from '../src/push';
import { unifiedPushSender } from '../src/wake';
import { TEST_APP_URL } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();

async function loggedIn(name = `user-${randomUUID()}`) {
  const c = new Client(app);
  await c.login(name);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  return Object.assign(c, { userId: id });
}

const subscription = (): PushSubscriptionJson => ({
  endpoint: `https://push.example.test/${randomUUID()}`,
  keys: { p256dh: 'BPpublic', auth: 'secret' },
});

/** Records what would be sent; endpoints in `gone` answer as unsubscribed. */
function fakeSender(gone = new Set<string>()) {
  const sent: { endpoint: string; payload: ReminderPushData }[] = [];
  const send: PushSender = async (s, payload) => {
    sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) as ReminderPushData });
    return gone.has(s.endpoint) ? 'gone' : 'ok';
  };
  return { sent, send };
}

/** A reminder's opaque token (`reminderToken`). */
const tok = () => randomBytes(16).toString('hex');

/** Stores `n` due reminders (opaque tokens) for `userId` straight in the table. */
async function dueRows(userId: string, n: number) {
  const fireAt = new Date(Date.now() - 60_000);
  await sql`
    insert into reminders (user_id, token, fire_at)
    select ${userId}, 'bulk-' || i, ${fireAt} from generate_series(1, ${n}) i`;
}

const unsent = async (userId: string) =>
  (
    await sql<{ n: number }[]>`
      select count(*)::int n from reminders where user_id = ${userId} and sent_at is null`
  )[0]!.n;

/** A sender that records how many pushes are in flight at most, each taking `ms`. */
function countingSender(ms = 2) {
  const stats = { inFlight: 0, max: 0, sent: 0 };
  const send: PushSender = async () => {
    stats.max = Math.max(stats.max, ++stats.inFlight);
    await new Promise((r) => setTimeout(r, ms));
    stats.inFlight--;
    stats.sent++;
    return 'ok';
  };
  return { stats, send };
}

const at = (minutesFromNow: number) => new Date(Date.now() + minutesFromNow * 60_000).toISOString();

describe('push and reminders', () => {
  it('serves a stable VAPID public key', async () => {
    const c = await loggedIn();
    const a = (await (await c.request('/api/push/key')).json()) as { key: string };
    const b = (await (await c.request('/api/push/key')).json()) as { key: string };
    expect(a.key).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(b).toEqual(a);
  });

  it('keeps one subscription per session, gone when the session ends', async () => {
    const c = await loggedIn();
    const sub = () => c.request('/api/push/subscription');
    expect(await (await sub()).json()).toEqual({ subscribed: false });
    expect((await c.json('/api/push/subscription', 'PUT', subscription())).status).toBe(204);
    expect(await (await sub()).json()).toEqual({ subscribed: true });
    expect((await c.request('/api/push/subscription', { method: 'DELETE' })).status).toBe(204);
    expect(await (await sub()).json()).toEqual({ subscribed: false });

    await c.json('/api/push/subscription', 'PUT', subscription());
    await c.request('/api/auth/logout', { method: 'POST' });
    const rows = await sql`select 1 from push_subscriptions where user_id = ${c.userId}`;
    expect(rows).toEqual([]);
  });

  it('rejects malformed subscriptions and reminders', async () => {
    const c = await loggedIn();
    for (const body of [
      { ...subscription(), endpoint: 'http://insecure.example/x' },
      { endpoint: 'https://push.example.test/x' },
    ]) {
      expect((await c.json('/api/push/subscription', 'PUT', body)).status).toBe(400);
    }
    // Push services are on the internet: nothing in the server's own network.
    for (const endpoint of ['https://10.0.0.1/x', 'https://192.168.7.25:8443/x', 'https://[::1]/x'])
      expect(
        (await c.json('/api/push/subscription', 'PUT', { ...subscription(), endpoint })).status,
      ).toBe(400);
    expect(
      (
        await c.json('/api/push/wake', 'PUT', {
          transport: 'unifiedpush',
          ...subscription(),
          endpoint: 'https://127.0.0.1:2586/up',
        })
      ).status,
    ).toBe(400);
    const bad = { token: tok(), fire_at: 'tomorrow' };
    expect(
      (await c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [bad] })).status,
    ).toBe(400);
    // Older builds sent: the list's and the task's IDs.
    const old = { space_id: randomUUID(), item_id: randomUUID(), fire_at: at(30) };
    expect(
      (await c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [old] })).status,
    ).toBe(400);
  });

  it("refuses reminders from apps on an older protocol (their tokens have todo's labels), and notes this one's", async () => {
    const c = await loggedIn();
    const me = (await (await c.request('/api/me')).json()) as { id: string };
    const r = { token: tok(), fire_at: at(30) };
    for (const protocol of [undefined, SYNC_PROTOCOL - 1]) {
      const res = await c.json('/api/reminders', 'PUT', { reminders: [r], protocol });
      expect([res.status, await res.json()]).toEqual([426, { error: 'update' }]);
    }
    const listed = async () =>
      ((await (await c.request('/api/reminders')).json()) as { reminders: unknown[] }).reminders;
    expect(await listed()).toEqual([]);
    const [before] = await sql`select reminders_protocol from users where id = ${me.id}`;
    expect(before!.reminders_protocol).toBeNull();
    expect(
      (await c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [r] })).status,
    ).toBe(204);
    expect(await listed()).toHaveLength(1);
    const [after] = await sql`select reminders_protocol from users where id = ${me.id}`;
    expect(after!.reminders_protocol).toBe(SYNC_PROTOCOL);
  });

  it("never sends into the server's own network, and drops such subscriptions", async () => {
    // A real subscription's keys, so web-push gets as far as connecting.
    const keys = {
      p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    };
    const send = webPushSender(sql, 'mailto:test@example.test');
    const wake = unifiedPushSender(sql, 'mailto:test@example.test');
    // An address in the URL, and a name that resolves to one (checked when connecting).
    for (const endpoint of [
      'https://127.0.0.1:1/x',
      'https://[::ffff:10.0.0.1]/x',
      'https://localhost:1/x',
    ]) {
      expect(await send({ endpoint, keys }, '{}'), endpoint).toBe('gone');
      const target = {
        session_id: randomUUID(),
        user_id: randomUUID(),
        transport: 'unifiedpush' as const,
      };
      expect(await wake({ ...target, endpoint, ...keys }, 'normal'), endpoint).toBe('gone');
    }
  });

  it('replaces scheduled reminders, sends due ones once to every device', async () => {
    const name = `user-${randomUUID()}`;
    const c = await loggedIn(name);
    const c2 = await loggedIn(name);
    const other = await loggedIn();
    const subA = subscription();
    const subB = subscription();
    await c.json('/api/push/subscription', 'PUT', subA);
    await c2.json('/api/push/subscription', 'PUT', subB);
    await other.json('/api/push/subscription', 'PUT', subscription());

    const [due, later, dropped] = [tok(), tok(), tok()];
    const put = (reminders: unknown[]) =>
      c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders });
    const r = (token: string, fire_at: string) => ({ token, fire_at });
    const [past, future] = [at(-1), at(60)];
    expect((await put([r(due, past), r(later, future), r(dropped, future)])).status).toBe(204);
    expect((await put([r(due, past), r(later, future)])).status).toBe(204);
    const listed = (await (await c.request('/api/reminders')).json()) as {
      reminders: { token: string }[];
    };
    expect(listed.reminders.map((x) => x.token)).toEqual([due, later]);

    const { sent, send } = fakeSender(new Set([subB.endpoint]));
    await sendDueReminders(sql, send);
    const mine = sent.filter((s) => s.payload.userId === c.userId);
    expect(mine.map((s) => s.endpoint).sort()).toEqual([subA.endpoint, subB.endpoint].sort());
    expect(mine[0]!.payload).toEqual({
      type: 'reminder',
      userId: c.userId,
      fireAt: past,
      token: due,
    });
    // The other user got nothing; B's gone subscription was removed.
    expect(sent.some((s) => s.payload.userId === other.userId)).toBe(false);
    expect(await sql`select 1 from push_subscriptions where endpoint = ${subB.endpoint}`).toEqual(
      [],
    );

    // Sent once, even when the client sends the same set again.
    await put([r(due, past), r(later, future)]);
    const again = fakeSender();
    await sendDueReminders(sql, again.send);
    expect(again.sent.filter((s) => s.payload.userId === c.userId)).toEqual([]);

    // An empty set clears them all.
    expect((await put([])).status).toBe(204);
    expect(await sql`select 1 from reminders where user_id = ${c.userId}`).toEqual([]);
  });

  it("keeps calendar events' reminders apart: only an upload with events replaces them (Rv6Ratd8)", async () => {
    const c = await loggedIn();
    const [task, event, moved] = [tok(), tok(), tok()];
    const r = (token: string) => ({ token, fire_at: at(60) });
    const put = (body: object) =>
      c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, ...body });
    const listed = async () =>
      (
        (await (await c.request('/api/reminders')).json()) as { reminders: { token: string }[] }
      ).reminders
        .map((x) => x.token)
        .sort();
    expect((await put({ reminders: [r(task)], events: [r(event)] })).status).toBe(204);
    expect(await listed()).toEqual([task, event].sort());
    // A device that hasn't read the calendars (or an older app) sends tasks only: events stay.
    expect((await put({ reminders: [] })).status).toBe(204);
    expect(await listed()).toEqual([event]);
    // One that has, replaces them; an empty set clears them.
    expect((await put({ reminders: [r(task)], events: [r(moved)] })).status).toBe(204);
    expect(await listed()).toEqual([task, moved].sort());
    expect((await put({ reminders: [r(task)], events: [] })).status).toBe(204);
    expect(await listed()).toEqual([task]);
  });

  it('takes opaque tokens: the push and the email name only the token and the time', async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    const token = randomBytes(16).toString('hex');
    const later = randomBytes(16).toString('hex');
    const put = (reminders: unknown[]) =>
      c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders });
    const fireAt = at(-1);
    expect(
      (
        await put([
          { token, fire_at: fireAt },
          { token: later, fire_at: at(60) },
        ])
      ).status,
    ).toBe(204);
    // Not hex, or a task ID beside a token: refused.
    expect((await put([{ token: 'not hex', fire_at: fireAt }])).status).toBe(400);
    const listed = (await (await c.request('/api/reminders')).json()) as { reminders: unknown[] };
    expect(listed.reminders).toEqual([
      { token, fire_at: fireAt },
      { token: later, fire_at: expect.any(String) },
    ]);

    await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    const mails: string[] = [];
    const { sent, send } = fakeSender();
    await sendDueReminders(sql, send, new Date(), (due) =>
      emailReminders(
        sql,
        async (_to, _s, text) => void mails.push(text),
        new URL(TEST_APP_URL),
        due,
      ),
    );
    const mine = sent.filter((s) => s.payload.userId === c.userId);
    expect(mine.map((s) => s.payload)).toEqual([
      { type: 'reminder', userId: c.userId, fireAt, token },
    ]);
    expect(
      mails.some((m) => m.includes(`${TEST_APP_URL}/?reminder=${token}&at=${Date.parse(fireAt)}`)),
    ).toBe(true);
  });

  it('keeps a due reminder an upload right after its fire time leaves out, and sends it', async () => {
    const c = await loggedIn();
    const sub = subscription();
    await c.json('/api/push/subscription', 'PUT', sub);
    const token = randomBytes(16).toString('hex');
    const fireAt = at(-0.1);
    const put = (reminders: unknown[]) =>
      c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders });
    expect((await put([{ token, fire_at: fireAt }])).status).toBe(204);
    // The device uploads again before the next tick; its schedule holds only future reminders.
    const next = randomBytes(16).toString('hex');
    expect((await put([{ token: next, fire_at: at(60) }])).status).toBe(204);
    const { sent, send } = fakeSender();
    await sendDueReminders(sql, send);
    expect(sent.map((s) => s.payload)).toEqual([
      { type: 'reminder', userId: c.userId, fireAt: new Date(fireAt).toISOString(), token },
    ]);
    // Once sent, the next upload clears it.
    await put([{ token: next, fire_at: at(60) }]);
    expect(
      (await sql`select token from reminders where user_id = ${c.userId}`).map((r) => r.token),
    ).toEqual([next]);
  });

  it('drops reminders that are over an hour late instead of sending them', async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    const reminders = [{ token: tok(), fire_at: at(-90) }];
    await c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders });
    const { sent, send } = fakeSender();
    await sendDueReminders(sql, send);
    expect(sent.filter((s) => s.payload.userId === c.userId)).toEqual([]);
    const listed = (await (await c.request('/api/reminders')).json()) as { reminders: unknown[] };
    expect(listed.reminders).toEqual([]);
  });

  it('emails users who want it, one content-free email per run, in their language', async () => {
    const c = await loggedIn();
    const me = (await (await c.request('/api/me')).json()) as {
      email: string | null;
      reminderEmails: { available: boolean; on: boolean };
    };
    expect(me.email).toBeTruthy();
    expect(me.reminderEmails).toEqual({ available: true, on: false });
    const items = [tok(), tok()];
    const fireAt = at(-1);
    const put = (tokens: string[]) =>
      c.json('/api/reminders', 'PUT', {
        protocol: SYNC_PROTOCOL,
        reminders: tokens.map((token) => ({ token, fire_at: fireAt })),
      });
    const mails: { to: string; subject: string; text: string; html?: string }[] = [];
    const run = () =>
      sendDueReminders(sql, fakeSender().send, new Date(), (due) =>
        emailReminders(
          sql,
          async (to, subject, text, html) => {
            mails.push({ to, subject, text, html });
          },
          new URL(TEST_APP_URL),
          due,
        ),
      );

    // Off: nothing.
    await put([items[0]!]);
    await run();
    expect(mails.filter((m) => m.to === me.email)).toEqual([]);

    // On (German): one email for one reminder, linking to the task.
    const on = await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'de' });
    expect(on.status).toBe(204);
    await put([items[1]!]);
    await run();
    const got = mails.filter((m) => m.to === me.email);
    expect(got).toHaveLength(1);
    expect(got[0]!.subject).toBe('Du hast eine Erinnerung');
    const link = `${TEST_APP_URL}/?reminder=${items[1]!}&amp;at=${Date.parse(fireAt)}`;
    expect(got[0]!.text).toContain(link.replace('&amp;', '&'));
    expect(got[0]!.html).toContain('Aufgabe öffnen');
    expect(got[0]!.html).toContain(`href="${link}"`);

    // Two at once: one email, linking to the app.
    const two = [tok(), tok()];
    await put(two);
    await run();
    const last = mails.filter((m) => m.to === me.email).at(-1)!;
    expect(last.subject).toBe('Du hast 2 Erinnerungen');
    expect(last.text).toContain(`${TEST_APP_URL}/\n`);
    expect(last.html).toContain('Ensydo öffnen');
    expect(
      ((await (await c.request('/api/me')).json()) as { reminderEmails: unknown }).reminderEmails,
    ).toEqual({ available: true, on: true });
  });

  it('emails only a confirmed address (01#6)', async () => {
    const c = await loggedIn();
    await sql`update users set email_verified = false where id = ${c.userId}`;
    const on = await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    expect(on.status).toBe(400);
    expect(await on.json()).toEqual({ error: 'unverified' });
    // Turned on before the address had to be confirmed: still nothing goes to it.
    await sql`update users set email_reminders = true where id = ${c.userId}`;
    const to: string[] = [];
    const due = () => [{ user_id: c.userId, token: tok(), fire_at: new Date() }];
    await emailReminders(sql, async (addr) => void to.push(addr), new URL(TEST_APP_URL), due());
    expect(to).toEqual([]);
    // Confirmed: it goes out, and the switch works.
    await sql`update users set email_verified = true where id = ${c.userId}`;
    await emailReminders(sql, async (addr) => void to.push(addr), new URL(TEST_APP_URL), due());
    expect(to).toHaveLength(1);
    expect(
      (await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' })).status,
    ).toBe(204);
  });

  it(`sends a user at most ${REMINDER_EMAILS_PER_HOUR} reminder emails an hour (01#6)`, async () => {
    const c = await loggedIn();
    await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    const counter = new MemoryCounter();
    let sent = 0;
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      for (let i = 0; i < REMINDER_EMAILS_PER_HOUR + 5; i++)
        await emailReminders(
          sql,
          async () => void sent++,
          new URL(TEST_APP_URL),
          [{ user_id: c.userId, token: tok(), fire_at: new Date() }],
          counter,
        );
    } finally {
      info.mockRestore();
    }
    expect(sent).toBe(REMINDER_EMAILS_PER_HOUR);
  });

  it(`sends a user at most ${REMINDER_EMAILS_PER_DAY} reminder emails a UTC day, skipping the rest (lKuPjb7S)`, async () => {
    const c = await loggedIn();
    await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    let now = Date.parse('2026-11-09T00:00:00Z');
    const counter = new MemoryCounter(() => now);
    const sentAt: string[] = [];
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const send = async () => {
      await emailReminders(
        sql,
        async () => void sentAt.push(new Date(now).toISOString().slice(0, 10)),
        new URL(TEST_APP_URL),
        [{ user_id: c.userId, token: tok(), fire_at: new Date(now) }],
        counter,
        new Date(now),
      );
    };
    try {
      // One reminder every 20 minutes: 3 an hour (under the hourly limit), 72 in the day.
      for (let i = 0; i < 72; i++, now += 20 * 60_000) await send();
      const day1 = sentAt.filter((d) => d === '2026-11-09').length;
      expect(day1).toBe(REMINDER_EMAILS_PER_DAY);
      // The rest is skipped with a note (a count, no address), not held back for later.
      expect(info).toHaveBeenCalledWith('reminder emails skipped over the limit: 1');
      // The next UTC day starts over, and nothing from the day before comes along.
      expect(new Date(now).toISOString()).toBe('2026-11-10T00:00:00.000Z');
      await send();
      expect(sentAt.filter((d) => d === '2026-11-10')).toHaveLength(1);
    } finally {
      info.mockRestore();
    }
  });

  it('logs how many reminder emails it sent, without addresses', async () => {
    const c = await loggedIn();
    await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    const due = (user_id: string) => ({ user_id, token: tok(), fire_at: new Date() });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      await emailReminders(sql, async () => {}, new URL(TEST_APP_URL), [
        due(c.userId),
        due(c.userId),
      ]);
      expect(info).toHaveBeenCalledWith('reminder emails sent: 1');
      info.mockClear();
      // A failed send isn't counted; nothing sent, nothing logged.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await emailReminders(
        sql,
        async () => {
          throw new Error('smtp down');
        },
        new URL(TEST_APP_URL),
        [due(c.userId)],
      );
      warn.mockRestore();
      expect(info).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
  });

  it('sends past a push service that never answers, without waiting for the emails', async () => {
    const stuck = subscription();
    const fine = subscription();
    const a = await loggedIn();
    await a.json('/api/push/subscription', 'PUT', stuck);
    const b = await loggedIn();
    await b.json('/api/push/subscription', 'PUT', fine);
    const reminder = () => ({ token: tok(), fire_at: at(-1) });
    await a.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [reminder()] });
    await b.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [reminder()] });

    const sent: string[] = [];
    const send: PushSender = (s) => {
      if (s.endpoint === stuck.endpoint) return new Promise(() => {});
      sent.push(s.endpoint);
      return Promise.resolve('ok');
    };
    let emailed!: () => void;
    const email = () =>
      new Promise<void>((resolve) => {
        emailed = resolve;
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const run = sendDueReminders(sql, send, new Date(), email, 100);
      // Out while the email still hangs and the other push service never answers.
      await vi.waitFor(() => expect(sent).toContain(fine.endpoint));
      emailed();
      await run;
      expect(warn).toHaveBeenCalledWith('push failed:', 'timed out after 100 ms');
    } finally {
      warn.mockRestore();
    }
  });

  it('logs how many late reminders it dropped', async () => {
    const c = await loggedIn();
    const late = { token: tok(), fire_at: at(-120) };
    await c.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [late] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await sendDueReminders(sql, fakeSender().send);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^reminders: dropped \d+ more than/));
    } finally {
      warn.mockRestore();
    }
  });

  it('stopping the scheduler waits for the tick in flight', async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    await c.json('/api/reminders', 'PUT', {
      protocol: SYNC_PROTOCOL,
      reminders: [{ token: tok(), fire_at: at(-1) }],
    });
    const releases: (() => void)[] = [];
    let stop!: () => Promise<void>;
    const started = new Promise<void>((resolve) => {
      const send: PushSender = () => {
        resolve();
        return new Promise((done) => releases.push(() => done('ok')));
      };
      stop = startReminderScheduler(sql, send, 10);
    });
    await started;
    let stopped = false;
    const stopping = stop().then(() => (stopped = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(stopped).toBe(false);
    for (const release of releases) release();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('claims a whole burst in one tick, batch after batch', async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    const n = 2 * CLAIM_BATCH + 200;
    await dueRows(c.userId, n);
    const { stats, send } = countingSender(0);
    expect(await sendDueReminders(sql, send)).toBeGreaterThanOrEqual(n);
    expect(await unsent(c.userId)).toBe(0);
    expect(stats.sent).toBeGreaterThanOrEqual(n);
  });

  it(`sends at most ${SEND_CONCURRENCY} pushes at once`, async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    await dueRows(c.userId, SEND_CONCURRENCY * 3);
    const { stats, send } = countingSender();
    await sendDueReminders(sql, send);
    expect(stats.max).toBe(SEND_CONCURRENCY);
    expect(stats.sent).toBeGreaterThanOrEqual(SEND_CONCURRENCY * 3);
  });

  it(`sends reminder emails ${EMAIL_CONCURRENCY} at a time and counts every one`, async () => {
    const users = await Promise.all(
      Array.from({ length: EMAIL_CONCURRENCY + 4 }, async () => {
        const c = await loggedIn();
        await c.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
        return c.userId;
      }),
    );
    const stats = { inFlight: 0, max: 0 };
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      await emailReminders(
        sql,
        async () => {
          stats.max = Math.max(stats.max, ++stats.inFlight);
          await new Promise((r) => setTimeout(r, 5));
          stats.inFlight--;
        },
        new URL(TEST_APP_URL),
        users.map((user_id) => ({ user_id, token: 'tok', fire_at: new Date() })),
      );
      expect(stats.max).toBe(EMAIL_CONCURRENCY);
      expect(info).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledWith(`reminder emails sent: ${users.length}`);
    } finally {
      info.mockRestore();
    }
  });

  it('stopping the scheduler waits for a multi-batch tick to send everything it claimed', async () => {
    const c = await loggedIn();
    await c.json('/api/push/subscription', 'PUT', subscription());
    const n = CLAIM_BATCH + 100;
    await dueRows(c.userId, n);
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let sent = 0;
    let started!: () => void;
    const first = new Promise<void>((r) => (started = r));
    const send: PushSender = async () => {
      started();
      await gate;
      sent++;
      return 'ok';
    };
    const stop = startReminderScheduler(sql, send, 10);
    await first;
    let stopped = false;
    const stopping = stop().then(() => (stopped = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(stopped).toBe(false);
    open();
    await stopping;
    expect(sent).toBeGreaterThanOrEqual(n);
    expect(await unsent(c.userId)).toBe(0);
  });
});
