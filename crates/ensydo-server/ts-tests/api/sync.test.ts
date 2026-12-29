/**
 * Sync (black box): the key blob, session keys, push and pull, conflicts, purges, deleting spaces,
 * the live updates' stream and the 426 an old build gets. From the in-process data.test.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  PULL_PAGE_SIZE,
  MIN_SYNC_PROTOCOL,
  type PullResponse,
  type SessionInfo,
} from '@ensydo/kernel/protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/kernel/wire';
import { describe, expect, it } from 'vitest';
import { Client, TAKEN_PROTOCOLS } from './client';
import {
  addMember,
  pullRecords,
  push,
  pushRaw,
  pushRecords,
  rec,
  sawEvent,
  sealed,
  user,
} from './spaces';

const slot = {
  kdf: { alg: 'argon2id13', opslimit: 3, memlimit: 67108864 },
  salt: 'c2FsdHNhbHRzYWx0c2FsdA==',
  nonce: 'bm9uY2U=',
  ciphertext: 'Y2lwaGVydGV4dA==',
};
const blob = { v: 2, passphrase: slot, recovery: { nonce: 'bm9uY2U=', ciphertext: 'cmVj' } };
const b64 = (s: string) => Buffer.from(s).toString('base64');

async function loggedIn(name?: string) {
  const u = await user({ name });
  return Object.assign(u, { userId: u.id });
}

describe('key blob', () => {
  it('is created once, then only updated from the current rev', async () => {
    const c = await loggedIn();
    expect((await c.request('/api/keys')).status).toBe(404);
    const created = await c.json('/api/keys', 'PUT', { blob, rev: 0 });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ rev: 1 });
    expect(await (await c.request('/api/keys')).json()).toEqual({ blob, rev: 1 });

    // A second create (another device setting up at the same time) fails.
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBe(409);

    const changed = { ...blob, passphrase: { ...slot, nonce: 'eHg=' } };
    expect((await c.json('/api/keys', 'PUT', { blob: changed, rev: 1 })).status).toBe(200);
    // Based on the old rev: refused, the newer blob stays.
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 1 })).status).toBe(409);
    expect(await (await c.request('/api/keys')).json()).toEqual({ blob: changed, rev: 2 });
  });

  it('only stores v2 blobs', async () => {
    const c = await loggedIn();
    expect((await c.json('/api/keys', 'PUT', { blob: { v: 1, ...slot }, rev: 0 })).status).toBe(
      400,
    );
  });

  it('refuses Argon2 parameters past 1 GiB or 64 passes, takes those apps use', async () => {
    const c = await loggedIn();
    const put = (kdf: object) =>
      c.json('/api/keys', 'PUT', { blob: { ...blob, passphrase: { ...slot, kdf } }, rev: 0 });
    for (const kdf of [
      { alg: 'argon2id13', opslimit: 3, memlimit: 2 * 1024 ** 3 },
      { alg: 'argon2id13', opslimit: 100_000, memlimit: 67108864 },
    ])
      expect((await put(kdf)).status).toBe(400);
    expect((await put({ alg: 'argon2id13', opslimit: 3, memlimit: 256 * 1024 ** 2 })).status).toBe(
      200,
    );
  });

  it('rejects oversized blobs', async () => {
    const c = await loggedIn();
    const long = await c.json('/api/keys', 'PUT', {
      blob: { ...blob, passphrase: { ...slot, ciphertext: b64('x'.repeat(2000)) } },
      rev: 0,
    });
    expect(long.status).toBe(400);
    const huge = await c.json('/api/keys', 'PUT', { blob, rev: 0, padding: 'x'.repeat(20 * 1024) });
    expect(huge.status).toBe(413);
    expect((await c.request('/api/keys')).status).toBe(404);
  });
});

describe('API responses', () => {
  it('are never kept by a cache in between (no-store), errors included', async () => {
    const c = await loggedIn();
    for (const res of [
      await new Client().request('/api/health'),
      await c.request('/api/me'),
      await c.request('/api/keys'),
      await new Client().request('/api/me'),
    ])
      expect(res.headers.get('cache-control')).toBe('no-store');
    // The live updates' stream too (streamSSE sets no-cache, which a cache may still keep).
    const events = await c.request('/api/sync/events');
    expect(events.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(events.headers.get('cache-control')).toBe('no-store');
    await events.body?.cancel();
  });
});

describe('sessions', () => {
  it('keep a local key per session, gone after logout', async () => {
    const name = `user-${randomUUID()}`;
    const a = await loggedIn(name);
    const b = await loggedIn(name);
    const key = b64('k'.repeat(32));
    expect((await a.request('/api/session/key')).status).toBe(404);
    expect((await a.json('/api/session/key', 'PUT', { key })).status).toBe(204);
    const got = await a.request('/api/session/key');
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect(await got.json()).toEqual({ key });
    // Another session of the same user doesn't get it.
    expect((await b.request('/api/session/key')).status).toBe(404);

    // Gone with the session.
    const token = a.jar.header;
    await a.request('/api/auth/logout', { method: 'POST' });
    const replay = await new Client().request('/api/session/key', { headers: { cookie: token } });
    expect(replay.status).toBe(401);
  });

  it('rejects a malformed local key', async () => {
    const c = await loggedIn();
    for (const key of ['short', b64('x'.repeat(33)), '*'.repeat(44)]) {
      expect((await c.json('/api/session/key', 'PUT', { key })).status).toBe(400);
    }
  });

  it('are listed and can be revoked, which locks that device out', async () => {
    const name = `user-${randomUUID()}`;
    const phone = await loggedIn(name);
    const laptop = await loggedIn(name);
    await phone.json('/api/session/key', 'PUT', { key: b64('p'.repeat(32)) });
    const list = (await (await laptop.request('/api/sessions')).json()) as SessionInfo[];
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const other = list.find((s) => !s.current)!;

    // Someone else can't revoke it.
    const mallory = await loggedIn();
    expect((await mallory.request(`/api/sessions/${other.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );

    expect((await laptop.request(`/api/sessions/${other.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await phone.request('/api/session/key')).status).toBe(401);
    expect((await phone.request('/api/me')).status).toBe(401);
    expect((await laptop.request('/api/me')).status).toBe(200);
  });
});

describe('sync', () => {
  it('pushes and pulls records per space', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const key = randomUUID();
    const pushed = await pushRecords(c, [
      rec(c.userId, key, 'key', 0, 'master'),
      rec(list, list, 'list'),
    ]);
    expect(pushed.conflicts).toEqual([]);
    // In any order: the protocol doesn't promise one.
    expect(pushed.accepted.map((a) => [a.space_id, a.id])).toEqual(
      expect.arrayContaining([
        [c.userId, key],
        [list, list],
      ]),
    );
    expect(pushed.accepted).toHaveLength(2);

    const pulled = await pullRecords(c);
    expect(pulled.spaces).toEqual(
      expect.arrayContaining([
        { id: c.userId, kind: 'personal', role: 'owner', members: 1 },
        { id: list, kind: 'list', role: 'owner', members: 1 },
      ]),
    );
    expect(pulled.records.map((r) => [r.space_id, r.id, r.key_id])).toEqual(
      expect.arrayContaining([
        [c.userId, key, 'master'],
        [list, list, `${list}:1`],
      ]),
    );
    expect(pulled.cursors[list]).toBe(pushed.accepted[1]!.seq);
    expect(pulled.more).toBe(false);
    expect((await pullRecords(c, pulled.cursors)).records).toEqual([]);
  });

  it("isolates users: no reading or writing another user's spaces", async () => {
    const alice = await loggedIn();
    const mallory = await loggedIn();
    const list = randomUUID();
    await pushRecords(alice, [rec(list, list, 'secret')]);

    const seen = await pullRecords(mallory, { [list]: 0, [alice.userId]: 0 });
    expect(seen.records).toEqual([]);
    expect(seen.spaces.map((s) => s.id)).toEqual([mallory.userId]);
    expect(Object.keys(seen.cursors)).toEqual([mallory.userId]);

    expect((await push(mallory, [rec(list, list, 'evil', 1)])).status).toBe(403);
    expect((await push(mallory, [rec(alice.userId, randomUUID(), 'x', 0, 'master')])).status).toBe(
      403,
    );
    const aliceRecords = (await pullRecords(alice)).records;
    expect(aliceRecords.map((r) => r.ciphertext)).toEqual([sealed('secret')]);
  });

  it('only accepts keys that belong to the space', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const other = randomUUID();
    for (const r of [
      rec(list, randomUUID(), 'x', 0, 'master'),
      rec(list, randomUUID(), 'x', 0, `${other}:1`),
      rec(c.userId, randomUUID(), 'x', 0, `${c.userId}:1`),
    ]) {
      expect((await push(c, [r])).status).toBe(400);
    }
    // Nothing was created by the refused pushes.
    expect((await pullRecords(c)).spaces).toHaveLength(1);
  });

  it("drops a new record under the ID of another list's record, unless the sender can edit that list or isn't in it", async () => {
    const alice = await loggedIn();
    const mallory = await loggedIn();
    const list = randomUUID();
    const item = randomUUID();
    await pushRecords(alice, [rec(list, list, 'list'), rec(list, item, 'real item')]);
    await addMember(alice, mallory, list, 'viewer');
    const own = randomUUID();
    const other = randomUUID();
    // A viewer of Alice's list squats her item's ID in a list of their own: dropped silently.
    const res = await pushRecords(mallory, [
      rec(own, own, 'list'),
      rec(own, item, 'fake'),
      rec(own, other, 'x'),
    ]);
    expect(res.accepted.map((a) => a.id).sort()).toEqual([own, other].sort());
    expect(res).toMatchObject({ conflicts: [], purged: [], deleted_spaces: [], refused: [] });
    expect((await pullRecords(alice)).records.find((r) => r.id === item)!.ciphertext).toEqual(
      sealed('real item'),
    );
    // Someone who isn't in the list (can't know its IDs): kept, as a backup of Alice's restored
    // into a new account brings her IDs along (JxVDSxy0: its tasks never reached its other devices).
    const eve = await loggedIn();
    const eves = randomUUID();
    const kept = await pushRecords(eve, [rec(eves, eves, 'list'), rec(eves, item, 'restored')]);
    expect(kept.accepted.map((a) => a.id).sort()).toEqual([eves, item].sort());
    expect((await pullRecords(eve)).records.find((r) => r.id === item)!.ciphertext).toEqual(
      sealed('restored'),
    );

    // An editor of the list could change the item anyway: allowed.
    expect(
      (await alice.json(`/api/spaces/${list}/members/${mallory.id}`, 'PUT', { role: 'editor' }))
        .status,
    ).toBe(204);
    const allowed = await pushRecords(mallory, [rec(own, item, 'copy')]);
    expect(allowed.accepted.map((a) => a.id)).toEqual([item]);
    expect((await pullRecords(alice)).records.find((r) => r.id === item)!.ciphertext).toEqual(
      sealed('real item'),
    );
  });

  it("never sends a list's members a copy of one of its records made in another list by someone outside it", async () => {
    // Mallory was in Alice's list (or has its read-only link): she knows its IDs, and she shares
    // another list with Alice and Bob.
    const [alice, bob, mallory] = [await loggedIn(), await loggedIn(), await loggedIn()];
    const list = randomUUID();
    const item = randomUUID();
    await pushRecords(alice, [rec(list, list, 'list'), rec(list, item, 'real item')]);
    const shared = randomUUID();
    await pushRecords(mallory, [rec(shared, shared, 'shared')]);
    await addMember(mallory, alice, shared);
    await addMember(mallory, bob, shared);

    const res = await pushRecords(mallory, [rec(shared, item, 'fake')]);
    expect(res.accepted.map((a) => a.id)).toEqual([item]);
    const copy = (r: PullResponse) => r.records.find((x) => x.id === item && x.space_id === shared);
    // Alice's devices get only her own list's record; Bob, who isn't in it, gets the copy.
    const pulled = await pullRecords(alice);
    expect(pulled.records.filter((r) => r.id === item)).toEqual([
      expect.objectContaining({ space_id: list, ciphertext: sealed('real item') }),
    ]);
    expect(copy(await pullRecords(bob))?.ciphertext).toEqual(sealed('fake'));
    // Changed later: still not sent to her, while her cursor moves past it.
    const seq = res.accepted[0]!.seq;
    const changed = await pushRecords(mallory, [rec(shared, item, 'fake 2', seq)]);
    const again = await pullRecords(alice, pulled.cursors);
    expect(copy(again)).toBeUndefined();
    expect(again.cursors[shared]).toBe(changed.accepted[0]!.seq);
    expect(copy(await pullRecords(bob))?.ciphertext).toEqual(sealed('fake 2'));
    // A copy whose original is gone (only a tombstone left) is a plain record.
    const other = randomUUID();
    await pushRecords(alice, [rec(list, other, 'gone soon')]);
    await pushRaw(alice, { records: [], purges: [{ space_id: list, id: other }] });
    await pushRecords(mallory, [rec(shared, other, 'new')]);
    expect(
      (await pullRecords(alice)).records.find((r) => r.id === other && r.space_id === shared),
    ).toBeTruthy();
  });

  it("never sends a list's members a copy one of its editors made in another list either", async () => {
    const [alice, bob, mallory] = [await loggedIn(), await loggedIn(), await loggedIn()];
    const [list, shared, item] = [randomUUID(), randomUUID(), randomUUID()];
    await pushRecords(alice, [rec(list, list, 'list'), rec(list, item, 'real item')]);
    await addMember(alice, mallory, list);
    await pushRecords(mallory, [rec(shared, shared, 'shared')]);
    await addMember(mallory, alice, shared);
    await addMember(mallory, bob, shared);
    const copy = async (c: Client) =>
      (await pullRecords(c)).records.filter((r) => r.id === item).map((r) => r.space_id);

    const res = await pushRecords(mallory, [rec(shared, item, 'copy')]);
    expect(res.accepted.map((a) => a.id)).toEqual([item]);
    expect(await copy(alice)).toEqual([list]);
    expect(await copy(bob)).toEqual([shared]);
    // The same once they left the list, and for what they change then.
    expect(
      (await alice.request(`/api/spaces/${list}/members/${mallory.id}`, { method: 'DELETE' }))
        .status,
    ).toBe(204);
    await pushRecords(mallory, [rec(shared, item, 'copy 2', res.accepted[0]!.seq)]);
    expect(await copy(alice)).toEqual([list]);
    expect(await copy(mallory)).toEqual([shared]);
    expect(await copy(bob)).toEqual([shared]);
  });

  it('lets personal spaces share an ID (every member keeps a list key under the same ID)', async () => {
    const alice = await loggedIn();
    const bob = await loggedIn();
    const key = randomUUID();
    await pushRecords(alice, [rec(alice.userId, key, 'a', 0, 'master')]);
    const res = await pushRecords(bob, [rec(bob.userId, key, 'b', 0, 'master')]);
    expect(res.accepted.map((a) => a.id)).toEqual([key]);
  });

  it('rejects a stale base_seq and returns the current version', async () => {
    const c = await loggedIn();
    const s = randomUUID();
    const id = randomUUID();
    const first = await pushRecords(c, [rec(s, id, 'v1')]);
    const seq1 = first.accepted[0]!.seq;
    const second = await pushRecords(c, [rec(s, id, 'v2', seq1)]);
    const seq2 = second.accepted[0]!.seq;
    expect(seq2).toBeGreaterThan(seq1);

    // Another device still based on v1.
    const other = randomUUID();
    const stale = await pushRecords(c, [rec(s, id, 'v2-other', seq1), rec(s, other, 'fine')]);
    expect(stale.accepted.map((a) => a.id)).toEqual([other]);
    expect(stale.conflicts).toEqual([
      { space_id: s, id, key_id: `${s}:1`, seq: seq2, ciphertext: sealed('v2') },
    ]);

    // A new record with base_seq 0 that already exists is a conflict too.
    const dup = await pushRecords(c, [rec(s, id, 'x')]);
    expect(dup.conflicts.map((r) => r.id)).toEqual([id]);
  });

  it('never overwrites a record pushed create_only (key records), but purges it', async () => {
    const c = await loggedIn();
    const key = (data: string, base_seq = 0, create_only?: boolean) => ({
      ...rec(c.userId, randomUUID(), data, base_seq, 'master'),
      ...(create_only === undefined ? {} : { create_only }),
    });
    const k = key('key A', 0, true);
    const first = await pushRecords(c, [k]);
    const seq = first.accepted[0]!.seq;
    const current = {
      space_id: c.userId,
      id: k.id,
      key_id: 'master',
      seq,
      ciphertext: sealed('key A'),
    };
    // Another device's key for the same version: a conflict, it gets the first one back.
    const race = await pushRecords(c, [{ ...k, ciphertext: sealed('key B') }]);
    expect(race.accepted).toEqual([]);
    expect(race.conflicts).toEqual([current]);
    // create_only with the current base_seq is refused too.
    const again = await pushRecords(c, [{ ...k, ciphertext: sealed('key B'), base_seq: seq }]);
    expect(again.conflicts).toEqual([current]);
    // An old client that merged its own key over it, with the right base_seq and no flag.
    const old = await pushRecords(c, [{ ...key('key B', seq), id: k.id }]);
    expect(old.conflicts).toEqual([current]);
    // Other records with the same seq rule are still written over.
    const s = key('settings', 0);
    const seqS = (await pushRecords(c, [s])).accepted[0]!.seq;
    expect(
      (await pushRecords(c, [{ ...s, ciphertext: sealed('v2'), base_seq: seqS }])).accepted,
    ).toHaveLength(1);
    // Purging a fixed record works (a deleted list's keys).
    const purged = await pushRaw(c, { records: [], purges: [{ space_id: c.userId, id: k.id }] });
    expect(purged.purged.map((p) => p.id)).toEqual([k.id]);
  });

  it('honours create_only only in the personal space: an editor of a list can freeze none of its records', async () => {
    const alice = await loggedIn();
    const mallory = await loggedIn();
    const list = randomUUID();
    const member = randomUUID();
    await pushRecords(alice, [rec(list, list, 'list'), rec(list, member, 'member')]);
    await addMember(alice, mallory, list);
    // A new record pushed create_only into Alice's list: a plain write, not a fixed one.
    const planted = randomUUID();
    const p = await pushRecords(mallory, [{ ...rec(list, planted, 'frozen'), create_only: true }]);
    expect(p.accepted.map((a) => a.id)).toEqual([planted]);
    // Alice can still write over it, and over her own record after an editor's create_only write.
    const over = await pushRecords(alice, [rec(list, planted, 'mine', p.accepted[0]!.seq)]);
    expect(over.accepted.map((a) => a.id)).toEqual([planted]);
    const seq = (await pullRecords(alice)).records.find((r) => r.id === member)!.seq;
    const m = await pushRecords(mallory, [
      { ...rec(list, member, 'member 2', seq), create_only: true },
    ]);
    expect(m.accepted.map((a) => a.id)).toEqual([member]);
    const again = await pushRecords(alice, [rec(list, member, 'member 3', m.accepted[0]!.seq)]);
    expect(again.accepted.map((a) => a.id)).toEqual([member]);
  });

  it('pages through records across spaces', async () => {
    const c = await loggedIn();
    const spaces = [randomUUID(), randomUUID()];
    const ids: string[] = [];
    for (const s of spaces) {
      // 1.4 pages in all, so a page holds records of both spaces.
      const batch = Array.from({ length: Math.ceil(PULL_PAGE_SIZE * 0.7) }, () => randomUUID());
      ids.push(...batch);
      for (let i = 0; i < batch.length; i += 500) {
        await pushRecords(
          c,
          batch.slice(i, i + 500).map((id) => rec(s, id, id)),
        );
      }
    }
    const seen: string[] = [];
    let cursors: Record<string, number> = {};
    let pages = 0;
    for (;;) {
      const page = await pullRecords(c, cursors);
      pages++;
      seen.push(...page.records.map((r) => r.id));
      cursors = page.cursors;
      if (!page.more) break;
    }
    expect(pages).toBe(2);
    expect(seen.sort()).toEqual(ids.sort());
  });

  it('validates push and pull bodies', async () => {
    const c = await loggedIn();
    const s = randomUUID();
    const bad = [
      { records: [{ ...rec(s, randomUUID(), 'x'), id: 'not-a-uuid' }] },
      { records: [{ ...rec(s, randomUUID(), 'x'), space_id: 'nope' }] },
      { records: [{ ...rec(s, randomUUID(), 'x'), key_id: 'other' }] },
      { records: [{ ...rec(s, randomUUID(), 'x'), ciphertext: '***' }] },
      { records: [{ ...rec(s, randomUUID(), 'x'), base_seq: -1 }] },
      { records: [], purges: [{ space_id: s, id: 'nope' }] },
      { records: [], delete_spaces: ['nope'] },
    ];
    for (const body of bad) expect((await c.json('/api/sync/push', 'POST', body)).status).toBe(400);
    // A big one too (its list of issues was too long to send back, and it went out as a 500).
    const big = Array.from({ length: 500 }, () => ({
      ...rec(s, randomUUID(), 'x'),
      id: 'not-a-uuid',
      ciphertext: 'A'.repeat(2400),
    }));
    expect((await c.json('/api/sync/push', 'POST', { records: big })).status).toBe(400);
    expect((await c.json('/api/sync/pull', 'POST', { cursors: { nope: 1 } })).status).toBe(400);
    expect((await c.json('/api/sync/pull', 'POST', { cursors: { [s]: -1 } })).status).toBe(400);
  });

  it("a move's purge (base_seq) leaves a record written since, and hands back that version", async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const id = randomUUID();
    const first = await pushRecords(c, [rec(list, list, 'list'), rec(list, id, 'item')]);
    const copied = first.accepted.find((a) => a.id === id)!.seq;
    // Another device writes it after the moving device copied it.
    const edited = await pushRecords(c, [rec(list, id, 'edited', copied)]);
    const now = edited.accepted[0]!.seq;
    const stale = await pushRaw(c, {
      records: [],
      purges: [{ space_id: list, id, base_seq: copied }],
    });
    expect(stale.purged).toEqual([]);
    expect(stale.conflicts.map((r) => [r.id, r.seq])).toEqual([[id, now]]);
    expect((await pullRecords(c)).records.map((r) => r.id).sort()).toEqual([id, list].sort());
    // Of the version it has now, it goes.
    const res = await pushRaw(c, { records: [], purges: [{ space_id: list, id, base_seq: now }] });
    expect(res.purged.map((p) => p.id)).toEqual([id]);
    expect(res.conflicts).toEqual([]);
  });

  it('purges records, leaving a tombstone other devices pull', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const id = randomUUID();
    await pushRecords(c, [rec(list, list, 'list'), rec(list, id, 'item')]);
    const before = await pullRecords(c);
    const res = await pushRaw(c, { records: [], purges: [{ space_id: list, id }] });
    expect(res.purged).toEqual([{ space_id: list, id, seq: expect.any(Number) }]);
    // Purging again, or in a space the server never saw, is a no-op.
    const unknown = { space_id: randomUUID(), id: randomUUID() };
    expect((await pushRaw(c, { records: [], purges: [unknown] })).purged).toEqual([]);
    expect((await pushRaw(c, { records: [], purges: [{ space_id: list, id }] })).purged).toEqual(
      [],
    );
    const page = await pullRecords(c, before.cursors);
    expect(page.records).toEqual([]);
    expect(page.purged).toEqual(res.purged);
    // A fresh device gets the tombstone too, not the record.
    const fresh = await pullRecords(c);
    expect(fresh.records.map((r) => r.id)).toEqual([list]);
    expect(fresh.purged.map((r) => r.id)).toEqual([id]);
    // A later write to a purged record is refused and reported as purged.
    const late = await pushRecords(c, [rec(list, id, 'edit', 5)]);
    expect(late.accepted).toEqual([]);
    expect(late.purged.map((r) => r.id)).toEqual([id]);
  });

  it('treats an upper-case ID as the same record: no way past a tombstone, a fixed key or the old-ID refusal', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const id = randomUUID();
    await pushRecords(c, [rec(list, list, 'list'), rec(list, id, 'item')]);
    await pushRaw(c, { records: [], purges: [{ space_id: list, id }] });
    // The same ID in upper case, as if new: still purged, the tombstone stays.
    const revived = await pushRecords(c, [rec(list, id.toUpperCase(), 'back')]);
    expect(revived.accepted).toEqual([]);
    expect(revived.purged.map((r) => r.id)).toEqual([id]);
    expect((await pullRecords(c)).records.map((r) => r.id)).not.toContain(id);

    // A key record pushed create_only isn't overwritten under its upper-case ID either.
    const key = randomUUID();
    const first = await pushRecords(c, [
      { ...rec(c.userId, key, 'key A', 0, 'master'), create_only: true },
    ]);
    const seq = first.accepted[0]!.seq;
    const over = await pushRecords(c, [rec(c.userId, key.toUpperCase(), 'key B', seq, 'master')]);
    expect(over.accepted).toEqual([]);
    expect(over.conflicts.map((r) => [r.id, r.ciphertext])).toEqual([[key, sealed('key A')]]);

    // A legacy derived ID (variant 10) in the personal space is refused in upper case too.
    const legacy = `${randomUUID().slice(0, 14)}8${randomUUID().slice(15, 19)}a${randomUUID().slice(20)}`;
    expect((await push(c, [rec(c.userId, legacy.toUpperCase(), 'old', 0, 'master')])).status).toBe(
      400,
    );
  });

  it('deletes a list space for good; later pushes into it are dropped', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    await pushRecords(c, [rec(list, list, 'list'), rec(list, randomUUID(), 'item')]);
    const res = await pushRaw(c, { records: [], delete_spaces: [list] });
    expect(res.deleted_spaces).toEqual([list]);
    const page = await pullRecords(c);
    expect(page.spaces.map((s) => s.id)).toEqual([c.userId]);
    const late = await pushRecords(c, [rec(list, randomUUID(), 'offline edit')]);
    expect(late.accepted).toEqual([]);
    expect(late.deleted_spaces).toEqual([list]);
    expect((await pullRecords(c)).records.some((r) => r.space_id === list)).toBe(false);
  });

  it('only lets the owner delete a list space, and never the personal space', async () => {
    const alice = await loggedIn();
    const bob = await loggedIn();
    const list = randomUUID();
    await pushRecords(alice, [rec(list, list, 'list')]);
    // Refused ones are skipped and reported, not a failed push: a device that queued them
    // (a member's trash purge, a member removed meanwhile) would be stuck on them for good.
    const del = (c: Client, id: string) => pushRaw(c, { records: [], delete_spaces: [id] });
    expect(await del(bob, list)).toEqual({
      accepted: [],
      conflicts: [],
      purged: [],
      deleted_spaces: [],
      refused: [list],
    });
    expect((await del(alice, alice.userId)).refused).toEqual([alice.userId]);
    const purge = await pushRaw(bob, { records: [], purges: [{ space_id: list, id: list }] });
    expect(purge.purged).toEqual([]);
    expect(purge.refused).toEqual([list]);
    // The rest of the push still goes through.
    const own = randomUUID();
    const mixed = await pushRaw(bob, {
      records: [rec(own, own, 'list')],
      purges: [{ space_id: list, id: list }],
      delete_spaces: [list],
    });
    expect(mixed.accepted.map((a) => a.id)).toEqual([own]);
    expect(mixed.refused).toEqual([list]);
    expect((await pullRecords(alice)).records.map((r) => r.id)).toEqual([list]);
  });

  it('requires a session', async () => {
    const c = new Client();
    expect((await c.json('/api/sync/pull', 'POST', { cursors: {} })).status).toBe(401);
    expect((await c.json('/api/sync/push', 'POST', { records: [] })).status).toBe(401);
    expect((await c.request('/api/keys')).status).toBe(401);
    expect((await c.request('/api/sessions')).status).toBe(401);
    expect((await c.request('/api/session/key')).status).toBe(401);
  });
});

describe('change events', () => {
  it("tell the user's other sessions about a push, not the pushing one", async () => {
    const name = `user-${randomUUID()}`;
    const a = await loggedIn(name);
    const b = await loggedIn(name);
    const other = await loggedIn();
    const list = randomUUID();

    const forB = await b.request('/api/sync/events');
    expect(forB.headers.get('content-type')).toContain('text/event-stream');
    const forA = await a.request('/api/sync/events');
    const forOther = await other.request('/api/sync/events');
    await pushRecords(a, [rec(list, list, 'list')]);
    const [gotB, gotA, gotOther] = await Promise.all([
      sawEvent(forB, 'sync'),
      sawEvent(forA, 'sync', 300),
      sawEvent(forOther, 'sync', 300),
    ]);
    expect([gotB, gotA, gotOther]).toEqual([true, false, false]);
  });

  it('require a session', async () => {
    expect((await new Client().request('/api/sync/events')).status).toBe(401);
  });
});

describe('old builds', () => {
  const raw = (c: Client, path: string, body: unknown) =>
    c.request(path, {
      method: 'POST',
      body: encodeWire(body),
      headers: { 'content-type': WIRE_TYPE },
    });

  it('are told to update (426) on pull and push, and nothing changes', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    // No protocol (from before it was sent), or an older one.
    for (const protocol of [undefined, 1, 2, MIN_SYNC_PROTOCOL - 1]) {
      const pulled = await raw(c, '/api/sync/pull', { cursors: {}, protocol });
      expect(pulled.status).toBe(426);
      expect(await pulled.json()).toEqual({ error: 'update' });
      const pushed = await raw(c, '/api/sync/push', {
        records: [
          { ...rec(list, list, 'list'), ciphertext: Buffer.from(sealed('list'), 'base64') },
        ],
        protocol,
      });
      expect(pushed.status).toBe(426);
    }
    expect((await pullRecords(c)).spaces.map((s) => s.id)).toEqual([c.userId]);
    // The others go through, in MessagePack both ways.
    for (const protocol of TAKEN_PROTOCOLS) {
      const ok = await raw(c, '/api/sync/pull', { cursors: {}, protocol });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe(WIRE_TYPE);
      expect(
        (decodeWire(new Uint8Array(await ok.arrayBuffer())) as { spaces: unknown[] }).spaces,
      ).toHaveLength(1);
      const pushed = await raw(c, '/api/sync/push', { records: [], protocol });
      expect(pushed.status).toBe(200);
    }
  });

  it('are told to update when they register keys without the protocol', async () => {
    const c = await loggedIn();
    const old = await c.json('/api/identity', 'PUT', {
      publicKey: c.publicKey,
      protocol: MIN_SYNC_PROTOCOL - 1,
    });
    expect(old.status).toBe(426);
  });
});
