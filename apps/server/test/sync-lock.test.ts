import { randomUUID } from 'node:crypto';
import type { PushResponse } from '@ensydo/core/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '../src/db';
import { pull } from '../src/sync';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

/**
 * Pushes into one space are serialised by locking its row (`push` in src/sync.ts), so within a
 * space seq order is commit order: a pull that moved its cursor past a seq never misses a record
 * committed later with a smaller one, and two pushes based on the same version of a record can't
 * both win. Nothing else would notice a refactor that drops the lock, so these tests hold one
 * push inside its transaction, right after its write, and race others against it (deep review 15#1). Both go red without the lock.
 */

const { app, sql } = setupApp();
/** Its own connections: the app's pool fills up with pushes waiting for the held one. */
const probe = connect(testConfig.databaseUrl);
afterAll(() => probe.end());

/** The advisory lock a held push waits for after writing its record (a trigger, below). */
const HOLD = 4242901;

beforeAll(async () => {
  await sql.unsafe(`
    create or replace function test_hold_push() returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(${HOLD});
      return null;
    end $$`);
});
afterAll(async () => {
  await sql`drop function if exists test_hold_push() cascade`;
});

/**
 * Runs `fn` while a push of record `id` is held right after its write, in its transaction (it
 * has its seq, nothing is committed); lets it go afterwards.
 */
async function holding<T>(id: string, fn: (release: () => Promise<void>) => Promise<T>) {
  const trigger = `test_hold_${id.replace(/-/g, '')}`;
  await sql.unsafe(`
    create trigger ${trigger} after insert or update on records for each row
    when (new.id = '${id}') execute function test_hold_push()`);
  const held = await probe.reserve();
  await held`select pg_advisory_lock(${HOLD})`;
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await held`select pg_advisory_unlock(${HOLD})`;
  };
  try {
    return await fn(release);
  } finally {
    await release();
    held.release();
    await sql.unsafe(`drop trigger ${trigger} on records`);
  }
}

/** The backend of the held push, once it waits for HOLD. */
const heldPid = () =>
  until(async () => {
    const [row] = await probe<{ pid: number }[]>`
      select pid from pg_locks
      where locktype = 'advisory' and objid = ${HOLD} and objsubid = 1 and not granted`;
    return row?.pid;
  }, 'the held push');

/** How many backends wait for `pid` (a lock it holds). */
const waitingFor = async (pid: number) => {
  const [row] = await probe<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
  return row!.n;
};

async function until<T>(check: () => Promise<T | undefined>, what: string): Promise<T> {
  const end = Date.now() + 10_000;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A promise and whether it has settled yet. */
function track<T>(promise: Promise<T>) {
  const t = { promise, settled: false };
  void promise.finally(() => (t.settled = true)).catch(() => {});
  return t;
}

const rec = (space: string, id: string, data: string, base_seq = 0) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq,
  // Opaque to the server, but it starts with the record format (3).
  ciphertext: Buffer.from([3, ...Buffer.from(data)]).toString('base64'),
});

async function loggedIn() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  return Object.assign(c, { userId: id });
}

const push = async (c: Client, records: unknown[]) => {
  const res = await c.json('/api/sync/push', 'POST', { records });
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
};

describe('pushes into one space at the same time', () => {
  it('commit in seq order: a pull in between misses nothing', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    await push(c, [rec(list, list, 'the list')]);
    const seen = new Set<string>();
    let cursors: Record<string, number> = {};
    const pullAll = async () => {
      for (let pages = 0; ; pages++) {
        expect(pages).toBeLessThan(20);
        const page = await pull(probe, c.userId, cursors);
        for (const r of page.records) seen.add(r.id);
        cursors = page.cursors;
        if (!page.more) break;
      }
    };
    await pullAll();

    const first = randomUUID();
    const others = Array.from({ length: 20 }, () => randomUUID());
    await holding(first, async (release) => {
      // One device's push has its seq and waits before committing…
      const held = track(push(c, [rec(list, first, 'first')]));
      const pid = await heldPid();
      // …while 20 others push into the same list.
      const pushes = others.map((id) => track(push(c, [rec(list, id, id)])));
      // With the lock they wait for the first; without it they commit with later seqs.
      await until(
        async () =>
          pushes.every((p) => p.settled) || (await waitingFor(pid)) > 0 ? true : undefined,
        'the other pushes to commit or wait',
      );
      // A third device pulls now, and again once everything is in.
      await pullAll();
      expect(held.settled).toBe(false);
      await release();
      const results = await Promise.all([held.promise, ...pushes.map((p) => p.promise)]);
      for (const r of results) expect(r.conflicts).toEqual([]);
    });
    await pullAll();
    expect([...seen].sort()).toEqual([list, first, ...others].sort());
  });

  it('based on the same version of a record: one wins, the other gets the winner as a conflict', async () => {
    const c = await loggedIn();
    const list = randomUUID();
    const id = randomUUID();
    const [base] = (await push(c, [rec(list, list, 'the list'), rec(list, id, 'v1')])).accepted
      .filter((a) => a.id === id)
      .map((a) => a.seq);

    const [one, two] = await holding(id, async (release) => {
      const one = track(push(c, [rec(list, id, 'one', base)]));
      const pid = await heldPid();
      const two = track(push(c, [rec(list, id, 'two', base)]));
      await until(
        async () => (two.settled || (await waitingFor(pid)) > 0 ? true : undefined),
        'the second push to finish or wait',
      );
      await release();
      return Promise.all([one.promise, two.promise]);
    });

    expect(one.accepted.map((a) => a.id)).toEqual([id]);
    expect(one.conflicts).toEqual([]);
    const won = one.accepted[0]!.seq;
    expect(won).toBeGreaterThan(base!);
    expect(two.accepted).toEqual([]);
    const { base_seq: _, ...winner } = rec(list, id, 'one');
    expect(two.conflicts).toEqual([{ ...winner, seq: won }]);
  });
});
