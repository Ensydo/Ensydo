import { randomBytes, randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL, type WakeInfo } from '@ensydo/core/protocol';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { connect } from '../src/db';
import { Waker, type Urgency, type WakeSend } from '../src/wake';
import { testConfig } from './env';
import { Client } from './helpers';

/** Records what would be sent; endpoints in `gone` answer as unsubscribed. */
function fakeWake(gone = new Set<string>()) {
  const sent: { endpoint: string; urgency: Urgency; at: number }[] = [];
  const send: WakeSend = async (t, urgency) => {
    sent.push({ endpoint: t.endpoint, urgency, at: Date.now() });
    return gone.has(t.endpoint) ? 'gone' : 'ok';
  };
  return { sent, send };
}

const DEBOUNCE = 300;
const sql = connect(testConfig.databaseUrl);
const fake = fakeWake();
const app = createApp({ config: testConfig, sql, wake: fake.send, wakeDebounceMs: DEBOUNCE });
afterAll(() => sql.end());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wakes from HTTP routes go out in the background: wait for them, however slow the machine. */
const poll = <T>(f: () => T) => expect.poll(f, { timeout: 10_000, interval: 20 });
const sealed = (s: string) => Buffer.from([3, ...Buffer.from(s)]).toString('base64');

async function device(name: string) {
  const c = new Client(app);
  await c.login(name);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  return Object.assign(c, { userId: id });
}

const unifiedPush = () => ({
  transport: 'unifiedpush' as const,
  endpoint: `https://ntfy.example.test/up${randomUUID()}`,
  keys: { p256dh: 'BPpublic', auth: 'secret' },
});

/** A record in the user's personal space: enough to count as a change. */
const pushChange = (c: Client & { userId: string }) =>
  c.json('/api/sync/push', 'POST', {
    records: [
      {
        space_id: c.userId,
        id: randomUUID(),
        key_id: 'master',
        ciphertext: sealed('x'),
        base_seq: 0,
      },
    ],
  });

const sentTo = (endpoint: string) => fake.sent.filter((s) => s.endpoint === endpoint);

describe('wake subscriptions', () => {
  it('stores one per session, says what the server supports, ends with the session', async () => {
    const c = await device(`user-${randomUUID()}`);
    const info = async () => (await (await c.request('/api/push/wake')).json()) as WakeInfo;
    expect(await info()).toMatchObject({ fcmProject: null, transport: null });
    expect((await info()).vapidKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);

    expect((await c.json('/api/push/wake', 'PUT', unifiedPush())).status).toBe(204);
    expect((await c.json('/api/push/wake', 'PUT', unifiedPush())).status).toBe(204);
    expect((await info()).transport).toBe('unifiedpush');
    const rows = await sql`select 1 from wake_subscriptions where user_id = ${c.userId}`;
    expect(rows).toHaveLength(1);

    expect((await c.request('/api/push/wake', { method: 'DELETE' })).status).toBe(204);
    expect((await info()).transport).toBe(null);

    await c.json('/api/push/wake', 'PUT', unifiedPush());
    await c.request('/api/auth/logout', { method: 'POST' });
    expect(await sql`select 1 from wake_subscriptions where user_id = ${c.userId}`).toEqual([]);
  });

  it('refuses FCM without the server key, and malformed subscriptions', async () => {
    const c = await device(`user-${randomUUID()}`);
    const put = (body: unknown) => c.json('/api/push/wake', 'PUT', body);
    expect((await put({ transport: 'fcm', token: 'abc' })).status).toBe(400);
    expect((await put({ ...unifiedPush(), endpoint: 'http://insecure.test/x' })).status).toBe(400);
    expect((await put({ transport: 'unifiedpush', endpoint: 'https://x.test/' })).status).toBe(400);
    expect((await put({ transport: 'carrier-pigeon' })).status).toBe(400);
  });
});

describe('wakes', () => {
  it('wake the other devices of the user at once, not the one that pushed', async () => {
    const name = `user-${randomUUID()}`;
    const a = await device(name);
    const b = await device(name);
    const subA = unifiedPush();
    const subB = unifiedPush();
    await a.json('/api/push/wake', 'PUT', subA);
    await b.json('/api/push/wake', 'PUT', subB);

    expect((await pushChange(a)).status).toBe(200);
    await poll(() => sentTo(subB.endpoint)).toMatchObject([{ urgency: 'normal' }]);
    expect(sentTo(subA.endpoint)).toEqual([]);
  });

  it('turn quick changes into one trailing wake per window', async () => {
    const a = await device(`user-${randomUUID()}`);
    const sub = unifiedPush();
    await a.json('/api/push/wake', 'PUT', sub);
    const mine = fakeWake();
    const waker = new Waker(sql, mine.send, DEBOUNCE);
    // The window on a fake clock: on real timers a slow CI box spread the burst over two.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      for (let i = 0; i < 4; i++) await waker.changed([a.userId]);
      expect(mine.sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(DEBOUNCE - 1);
      expect(mine.sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mine.sent).toHaveLength(2);
      expect(mine.sent[1]!.at - mine.sent[0]!.at).toBe(DEBOUNCE);
      // A change after the window wakes at once again.
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      await waker.changed([a.userId]);
      expect(mine.sent).toHaveLength(3);
    } finally {
      waker.stop();
      vi.useRealTimers();
    }
  });

  it('send a new reminder due soon at high priority, without waiting behind a normal wake', async () => {
    const name = `user-${randomUUID()}`;
    const a = await device(name);
    const b = await device(name);
    const subB = unifiedPush();
    await b.json('/api/push/wake', 'PUT', subB);

    await pushChange(a);
    const reminder = (minutes: number) => ({
      token: randomBytes(16).toString('hex'),
      fire_at: new Date(Date.now() + minutes * 60_000).toISOString(),
    });
    // Next week: nothing more than the change's normal wake.
    await a.json('/api/reminders', 'PUT', {
      protocol: SYNC_PROTOCOL,
      reminders: [reminder(7 * 24 * 60)],
    });
    await poll(() => sentTo(subB.endpoint).map((s) => s.urgency)).toEqual(['normal']);
    // In 20 minutes: high, right away (within the normal wake's window).
    await a.json('/api/reminders', 'PUT', { protocol: SYNC_PROTOCOL, reminders: [reminder(20)] });
    await poll(() => sentTo(subB.endpoint).map((s) => s.urgency)).toEqual(['normal', 'high']);
  });

  it('drop a subscription the push service says is gone', async () => {
    const name = `user-${randomUUID()}`;
    const a = await device(name);
    const b = await device(name);
    const subB = unifiedPush();
    await b.json('/api/push/wake', 'PUT', subB);
    const waker = new Waker(sql, fakeWake(new Set([subB.endpoint])).send, DEBOUNCE);
    await waker.changed([a.userId]);
    expect(await sql`select 1 from wake_subscriptions where user_id = ${a.userId}`).toEqual([]);
    waker.stop();
  });

  it("are high for a change by someone else (a shared list), normal for one's own", async () => {
    const owner = await device(`user-${randomUUID()}`);
    const sub = unifiedPush();
    await owner.json('/api/push/wake', 'PUT', sub);
    const mine = fakeWake();
    const waker = new Waker(sql, mine.send, DEBOUNCE);
    await waker.changed([owner.userId], { by: owner.userId });
    await sleep(DEBOUNCE + 50);
    await waker.changed([owner.userId], { by: randomUUID() });
    expect(mine.sent.map((s) => s.urgency)).toEqual(['normal', 'high']);
    waker.stop();
  });

  it('go only to the members of spaces a push changed, never for purges it refused', async () => {
    const victim = await device(`user-${randomUUID()}`);
    const subVictim = unifiedPush();
    await victim.json('/api/push/wake', 'PUT', subVictim);
    const name = `user-${randomUUID()}`;
    const [m1, m2] = [await device(name), await device(name)];
    const subM2 = unifiedPush();
    await m2.json('/api/push/wake', 'PUT', subM2);

    // Purges in the victim's personal space (refused: not theirs to write), next to the deletion
    // of a list the server never saw, which counts as done.
    const res = await m1.json('/api/sync/push', 'POST', {
      records: [],
      purges: [{ space_id: victim.userId, id: randomUUID() }],
      delete_spaces: [randomUUID()],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ purged: [], refused: [victim.userId] });
    // The pusher's own other device hears of the deletion; the victim's devices hear nothing.
    await poll(() => sentTo(subM2.endpoint)).toHaveLength(1);
    await sleep(DEBOUNCE);
    expect(sentTo(subVictim.endpoint)).toEqual([]);
  });
});
