import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createSession, revokeSession } from '../src/auth';
import { connect } from '../src/db';
import { ChangeFeed } from '../src/events';
import { testConfig } from './env';
import { Client, type TestApp } from './helpers';

/**
 * Sync streams end as soon as their session does (cmMjtLZI): logout, a revoked device, a deleted
 * account, in whichever server process. They no longer look the session up on every ping.
 */

/** Reads a server-sent event stream: which events came, and whether (when) it ended. */
function watch(res: Response) {
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: string[] = [];
  let endedAt: number | undefined;
  const done = (async () => {
    let text = '';
    for (;;) {
      const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
      for (const m of text.matchAll(/event: (\w+)/g)) events.push(m[1]!);
      text = text.slice(text.lastIndexOf('\n\n') + 2);
    }
    endedAt = Date.now();
  })();
  return {
    events,
    get ended() {
      return endedAt;
    },
    /** True once the stream has ended, false if it's still open after `ms`. */
    async endsWithin(ms: number) {
      await Promise.race([done, new Promise((r) => setTimeout(r, ms))]);
      return endedAt !== undefined;
    },
    async until(name: string, ms = 5000) {
      const deadline = Date.now() + ms;
      while (!events.includes(name) && Date.now() < deadline)
        await new Promise((r) => setTimeout(r, 10));
      return events.includes(name);
    },
    close: () => reader.cancel().catch(() => {}),
  };
}

/**
 * Opens a stream whose periodic check is a whole interval away. Streams spread their first check
 * over the interval (`Math.random()`, so streams opened together don't check together); a draw
 * near 1 would check within the test's window and see the expiry.
 */
async function unspread<T>(open: () => Promise<T>): Promise<T> {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  try {
    return await open();
  } finally {
    random.mockRestore();
  }
}

const sqlA = connect(testConfig.databaseUrl);
const sqlB = connect(testConfig.databaseUrl);
const feedA = new ChangeFeed();
const feedB = new ChangeFeed();
const stops: (() => Promise<void>)[] = [];
/** Two server processes on one database; streams keep the default 25 s ping. */
const appA = createApp({ config: testConfig, sql: sqlA, feed: feedA });
const appB = createApp({ config: testConfig, sql: sqlB, feed: feedB });

beforeAll(async () => {
  stops.push(await feedA.listen(sqlA), await feedB.listen(sqlB));
  await Promise.all([sqlA`select 1`, sqlB`select 1`]);
});
afterAll(async () => {
  await Promise.all(stops.map((stop) => stop()));
  await Promise.all([sqlA.end(), sqlB.end()]);
});

async function loggedIn(app: TestApp, name = `user-${randomUUID()}`) {
  const c = new Client(app);
  await c.login(name);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  const [session] = await sqlA<{ id: string }[]>`
    select id from sessions where user_id = ${id} order by created_at desc limit 1`;
  return Object.assign(c, { userId: id, sessionId: session!.id });
}

async function openStream(c: Client) {
  const stream = watch(await c.request('/api/sync/events'));
  expect(await stream.until('ready')).toBe(true);
  return stream;
}

/** Well under the 25 s ping, where the old check would have ended them. */
const AT_ONCE = 3000;

describe('a sync stream ends at once', () => {
  it('on logout', async () => {
    const c = await loggedIn(appA);
    const stream = await openStream(c);
    const start = Date.now();
    expect((await c.request('/api/auth/logout', { method: 'POST' })).status).toBe(204);
    expect(await stream.endsWithin(AT_ONCE)).toBe(true);
    expect(stream.ended! - start).toBeLessThan(AT_ONCE);
    expect(stream.events).not.toContain('ping');
  });

  it('when another process revokes the session, and only that one', async () => {
    const name = `user-${randomUUID()}`;
    const phone = await loggedIn(appA, name);
    const laptop = await loggedIn(appB, name);
    const onPhone = await openStream(phone);
    const onLaptop = await openStream(laptop);
    // Revoked from the laptop, on the other server process.
    expect(await revokeSession(sqlB, laptop.userId, phone.sessionId)).toBe(true);
    expect(await onPhone.endsWithin(AT_ONCE)).toBe(true);
    expect(await onLaptop.endsWithin(300)).toBe(false);
    await onLaptop.close();
  });

  it('when the account is deleted (the sessions go with it)', async () => {
    const c = await loggedIn(appB);
    const stream = await openStream(c);
    await sqlA`delete from users where id = ${c.userId}`;
    expect(await stream.endsWithin(AT_ONCE)).toBe(true);
  });

  it('when its session is one of many ended at once (100 per NOTIFY)', async () => {
    const c = await loggedIn(appA);
    const stream = await openStream(c);
    for (let i = 0; i < 250; i++) await createSession(sqlA, c.userId);
    const ids = await sqlA<{ id: string }[]>`select id from sessions where user_id = ${c.userId}`;
    const heard = new Set<string>();
    for (const { id } of ids) feedA.whenEnded(id, () => heard.add(id));
    // 251 in one statement: three NOTIFYs, every ID in one of them.
    await sqlB`delete from sessions where user_id = ${c.userId}`;
    expect(await stream.endsWithin(AT_ONCE)).toBe(true);
    await expect.poll(() => heard.size).toBe(251);
  });
});

describe('a read-only link’s stream', () => {
  async function linkedList(app = appA) {
    const c = await loggedIn(app);
    const publicKey =
      Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';
    expect((await c.json('/api/identity', 'PUT', { publicKey })).status).toBe(204);
    const list = randomUUID();
    const ciphertext = Buffer.from([3, ...Buffer.from('opaque')]).toString('base64');
    const record = { space_id: list, id: list, key_id: `${list}:1`, base_seq: 0, ciphertext };
    expect((await c.json('/api/sync/push', 'POST', { records: [record] })).status).toBe(200);
    const token = randomBytes(32).toString('base64url');
    const sealed = Buffer.from('sealed').toString('base64');
    const made = await c.json(`/api/spaces/${list}/link`, 'POST', {
      id: randomUUID(),
      token,
      sealed,
      expiresAt: null,
    });
    expect(made.status).toBe(204);
    const stream = watch(await new Client(app).request(`/api/view/${token}/events`));
    expect(await stream.until('ready')).toBe(true);
    return { list, stream };
  }

  it('ends at once when the link goes by side effect (its list deleted or handed on)', async () => {
    const { list, stream } = await linkedList();
    // What 038's triggers do, from another process: no route tells the viewers.
    await sqlB`delete from view_links where space_id = ${list}`;
    expect(await stream.endsWithin(AT_ONCE)).toBe(true);
    expect(stream.events).toContain('sync');
  });

  it("doesn't look the link up on every ping", async () => {
    const app = createApp({ config: testConfig, sql: sqlA, eventPingMs: 50 });
    const { list, stream } = await unspread(() => linkedList(app));
    // Expired without its row going: only a lookup would notice.
    await sqlA`update view_links set expires_at = now() where space_id = ${list}`;
    expect(await stream.endsWithin(600)).toBe(false);
    expect(stream.events.filter((e) => e === 'ping').length).toBeGreaterThanOrEqual(3);
    await stream.close();
  });
});

describe('the periodic session check', () => {
  it("doesn't run on every ping", async () => {
    const app = createApp({ config: testConfig, sql: sqlA, eventPingMs: 50 });
    const c = await loggedIn(app);
    const stream = await unspread(() => openStream(c));
    // Expired without its row going (no NOTIFY): only a lookup would notice.
    await sqlA`update sessions set expires_at = now() where id = ${c.sessionId}`;
    expect(await stream.endsWithin(600)).toBe(false);
    expect(stream.events.filter((e) => e === 'ping').length).toBeGreaterThanOrEqual(3);
    await stream.close();
  });

  it('ends an expired session’s stream once it runs', async () => {
    const app = createApp({ config: testConfig, sql: sqlA, eventPingMs: 50, streamCheckMs: 200 });
    const c = await loggedIn(app);
    const stream = await openStream(c);
    await sqlA`update sessions set expires_at = now() where id = ${c.sessionId}`;
    expect(await stream.endsWithin(AT_ONCE)).toBe(true);
  });
});

describe('reconnects', () => {
  it('are spread: every stream says to wait a random 1–15 s before reconnecting', async () => {
    const waits = new Set<number>();
    for (let i = 0; i < 5; i++) {
      const res = await (await loggedIn(appA)).request('/api/sync/events');
      const reader = res.body!.getReader();
      let text = '';
      while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
      await reader.cancel();
      expect(text).toContain('event: ready');
      const retry = Number(/^retry: (\d+)$/m.exec(text)?.[1]);
      expect(retry).toBeGreaterThanOrEqual(1_000);
      expect(retry).toBeLessThan(15_000);
      waits.add(retry);
    }
    expect(waits.size).toBeGreaterThan(1);
  });
});
