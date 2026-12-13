import { randomUUID } from 'node:crypto';
import type { PushResponse } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { RecordQuota } from '../src/quotas';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

const { sql } = setupApp();
/** Limits low enough to reach in a test (the server's are in DEFAULT_LIMITS). */
const app = createApp({
  config: {
    ...testConfig,
    limits: {
      records: 6,
      recordBytes: 4000,
      lists: 2,
      writes: 20,
      writeBytes: 20_000,
      files: 2,
      invites: 2,
      joinInvitations: 2,
    },
  },
  sql,
});

const fakeKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

async function user() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  await c.json('/api/identity', 'PUT', { publicKey: fakeKey() });
  return Object.assign(c, { id: me.id });
}

/** A record of `size` bytes, starting with the record format (3) as every record does. */
const rec = (space: string, id: string = randomUUID(), size = 100, base_seq = 0) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq,
  ciphertext: Buffer.from([3, ...Buffer.alloc(size - 1, 1)]).toString('base64'),
});

const push = (c: Client, records: unknown[]) => c.json('/api/sync/push', 'POST', { records });

/** A push's answer: the spaces it left out for the quota, and the ones it wrote to. */
async function pushed(c: Client, records: unknown[]) {
  const res = await push(c, records);
  expect(res.status).toBe(200);
  const body = (await res.json()) as PushResponse;
  return {
    full: body.full ?? [],
    wrote: [...new Set(body.accepted.map((a) => a.space_id))].sort(),
  };
}

describe('record quota', () => {
  it('refuses new records past the limit, counted for the list owner', async () => {
    const [ann, bob] = [await user(), await user()];
    const list = randomUUID();
    expect((await push(ann, [rec(list, list), rec(list), rec(list), rec(list)])).status).toBe(200);
    // Bob's records in Ann's list are Ann's: shared lists count for their owner.
    const share = await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed: 'AnNlYWxlZA==',
    });
    expect(share.status).toBe(204);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: { id: string }[];
    };
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    expect((await push(bob, [rec(list), rec(list)])).status).toBe(200);
    expect(await pushed(bob, [rec(list)])).toEqual({ full: [list], wrote: [] });
    // Bob's own lists are his: they go through in the same push (a full
    // list's owner refused the whole push, the member's own lists and everyone else's).
    const own = randomUUID();
    expect(await pushed(bob, [rec(list), rec(own, own)])).toEqual({ full: [list], wrote: [own] });
    // Ann can still tidy up her full list (edits get headroom); only new records wait.
    const [first] = await sql<{ id: string; seq: number }[]>`
      select id, seq from records where space_id = ${list} order by seq limit 1`;
    expect(await pushed(ann, [rec(list, first!.id, 100, first!.seq)])).toEqual({
      full: [],
      wrote: [list],
    });
  });

  it('counts space by space, the personal space first', async () => {
    const ann = await user();
    const [list, other] = [randomUUID(), randomUUID()];
    expect((await push(ann, [rec(list, list), rec(list), rec(list)])).status).toBe(200);
    // Room for three: the personal space's record goes first, then the lists that still fit.
    const personal = { ...rec(ann.id), key_id: 'master' };
    const records = [rec(list), rec(list), rec(list), rec(other, other), personal];
    expect(await pushed(ann, records)).toEqual({ full: [list], wrote: [ann.id, other].sort() });
  });

  it('refuses growth past the byte limit, but edits get some headroom', async () => {
    const ann = await user();
    const list = randomUUID();
    const big = rec(list, list, 1900);
    expect((await push(ann, [big, rec(list, randomUUID(), 1900)])).status).toBe(200);
    // A new record that doesn't fit:
    expect((await pushed(ann, [rec(list, randomUUID(), 300)])).full).toEqual([list]);
    // An edit that grows a record a little still goes (5% headroom: up to 4200 bytes)...
    const seqOf = async () =>
      (
        await sql<{ seq: number }[]>`
        select seq from records where space_id = ${list} and id = ${list}`
      )[0]!.seq;
    expect((await push(ann, [rec(list, list, 2300, await seqOf())])).status).toBe(200);
    // ... but not far past it.
    const next = await seqOf();
    expect((await pushed(ann, [rec(list, list, 2500, next)])).full).toEqual([list]);
    // Shrinking always does.
    expect((await push(ann, [rec(list, list, 100, next)])).status).toBe(200);
  });

  it('measures again once near the limit, so freed room is seen', async () => {
    let now = 0;
    const quota = new RecordQuota({ records: 10, recordBytes: 1_000_000 }, () => now);
    const owner = randomUUID();
    // Nobody owns anything yet: 0 measured, then counted up in memory.
    expect(await quota.allows(sql, owner, { records: 5, bytes: 10 })).toBe(true);
    expect(await quota.allows(sql, owner, { records: 4, bytes: 10 })).toBe(true);
    // Near the limit: measured again (still 0 in the database), so this fits.
    expect(await quota.allows(sql, owner, { records: 10, bytes: 10 })).toBe(true);
    expect(await quota.allows(sql, owner, { records: 1, bytes: 10 })).toBe(true);
    now += 11 * 60_000;
    expect(await quota.allows(sql, owner, { records: 11, bytes: 0 })).toBe(false);
    // Nothing added: always fine.
    expect(await quota.allows(sql, owner, { records: 0, bytes: -5 })).toBe(true);
  });
});

describe('write limits', () => {
  it('refuses more lists than an account may own', async () => {
    const ann = await user();
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    expect((await push(ann, [rec(a, a), rec(b, b)])).status).toBe(200);
    const res = await push(ann, [rec(c, c)]);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_many_lists' });
    // Writing to the ones it has goes on.
    expect((await push(ann, [rec(a)])).status).toBe(200);
  });

  it('pauses an account that pushes too many records in a short time', async () => {
    const [ann, bob] = [await user(), await user()];
    const list = randomUUID();
    const records = Array.from({ length: 5 }, () => rec(list, randomUUID(), 10));
    // 20 per window: the same records again and again count too (no quota growth).
    for (let i = 0; i < 4; i++) expect((await push(ann, records)).status).not.toBe(429);
    const res = await push(ann, records);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'too_many_writes' });
    // Per account: Bob isn't held up.
    const own = randomUUID();
    expect((await push(bob, [rec(own, own, 10)])).status).toBe(200);
    // Pulls and purges go on.
    expect((await ann.json('/api/sync/pull', 'POST', { cursors: {} })).status).toBe(200);
    const purge = { space_id: list, id: records[0]!.id };
    expect(
      (await ann.json('/api/sync/push', 'POST', { records: [], purges: [purge] })).status,
    ).toBe(200);
  });

  it('pauses an account that sends too many purges and list deletions, apart from its writes', async () => {
    const ann = await user();
    const list = randomUUID();
    const deletions = (purges: number, lists: number) =>
      ann.json('/api/sync/push', 'POST', {
        records: [],
        purges: Array.from({ length: purges }, () => ({ space_id: list, id: randomUUID() })),
        delete_spaces: Array.from({ length: lists }, () => randomUUID()),
      });
    // 20 per window, both counted, done or not (each one done leaves a row no quota counts).
    expect((await deletions(10, 5)).status).toBe(200);
    const res = await deletions(4, 2);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'too_many_writes' });
    // Writing goes on.
    expect((await push(ann, [rec(list, list, 10)])).status).toBe(200);
  });
});

describe('other limits', () => {
  it('limits the number of attachments per account', async () => {
    const ann = await user();
    const list = randomUUID();
    const item = randomUUID();
    await push(ann, [rec(list, list, 10), rec(list, item, 10)]);
    const put = () =>
      ann.request(`/api/spaces/${list}/files/${randomUUID()}?item=${item}`, {
        method: 'PUT',
        body: new Uint8Array(100),
        headers: { 'content-type': 'application/octet-stream' },
      });
    expect((await put()).status).toBe(204);
    expect((await put()).status).toBe(204);
    const res = await put();
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_many_files' });
  });

  it("counts attachments for the list's owner, whoever uploaded them (HS7FANsw)", async () => {
    const [ann, bob] = [await user(), await user()];
    const list = randomUUID();
    const item = randomUUID();
    await push(ann, [rec(list, list, 10), rec(list, item, 10)]);
    const invite = { to: bob.id, kind: 'invite', sealed: 'AnNlYWxlZA==' };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: { id: string }[];
    };
    expect(
      (await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' })).status,
    ).toBe(204);
    const put = (c: Client, space: string, on: string) =>
      c.request(`/api/spaces/${space}/files/${randomUUID()}?item=${on}`, {
        method: 'PUT',
        body: new Uint8Array(100),
        headers: { 'content-type': 'application/octet-stream' },
      });
    const used = async (c: Client) =>
      ((await (await c.request('/api/me')).json()) as { files: { usedBytes: number } }).files
        .usedBytes;

    // One each into Ann's list: both are hers, so a third (by either) is over her limit of 2.
    expect((await put(ann, list, item)).status).toBe(204);
    expect((await put(bob, list, item)).status).toBe(204);
    const res = await put(bob, list, item);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_many_files' });
    expect([await used(ann), await used(bob)]).toEqual([200, 0]);
    // Bob's own list counts for him.
    const own = randomUUID();
    await push(bob, [rec(own, own, 10)]);
    expect((await put(bob, own, own)).status).toBe(204);
    expect(await used(bob)).toBe(100);
  });

  it('limits list invitations per day', async () => {
    const ann = await user();
    const list = randomUUID();
    await push(ann, [rec(list, list, 10)]);
    const invite = async () =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', {
        to: (await user()).id,
        kind: 'invite',
        sealed: 'AnNlYWxlZA==',
      });
    expect((await invite()).status).toBe(204);
    expect((await invite()).status).toBe(204);
    const res = await invite();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'too_many_invites' });
  });

  it('limits server invitations per admin and day', async () => {
    const admin = await user();
    await sql`update users set role = 'admin' where id = ${admin.id}`;
    const invite = () =>
      admin.json('/api/admin/invitations', 'POST', { email: `${randomUUID()}@example.test` });
    expect((await invite()).status).toBe(200);
    expect((await invite()).status).toBe(200);
    const res = await invite();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'too_many_invitations' });
  });
});

describe('client errors', () => {
  const report = (ip: string, body: string, cookie?: string) =>
    app.request('/api/client-errors', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': ip,
        ...(cookie ? { cookie } : {}),
      },
    });
  const one = JSON.stringify({ errors: [{ where: 'test', message: 'x', at: 1, version: 'v' }] });

  it('takes 30 reports a minute from an address', async () => {
    const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await report(ip, one)).status);
    expect(codes.slice(0, 30).every((s) => s !== 429)).toBe(true);
    expect(codes[30]).toBe(429);
  });
});
