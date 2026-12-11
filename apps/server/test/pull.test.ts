import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { pull } from '../src/sync';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();

const rec = (space: string, id: string, base_seq = 0) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq,
  ciphertext: Buffer.from([3, ...Buffer.from(id)]).toString('base64'),
});

describe('pull across spaces', () => {
  it('pages through several spaces with one cursor each', async () => {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const { id: userId } = (await (await c.request('/api/me')).json()) as { id: string };
    const lists = [randomUUID(), randomUUID(), randomUUID()];
    const sent = new Set<string>();
    for (const list of lists) {
      const records = [list, randomUUID(), randomUUID()].map((id) => rec(list, id));
      for (const r of records) sent.add(`${list}/${r.id}`);
      const res = await c.json('/api/sync/push', 'POST', { records });
      expect(res.status).toBe(200);
    }
    // One list without anything newer than its cursor.
    const empty = randomUUID();
    await c.json('/api/sync/push', 'POST', { records: [rec(empty, empty)] });
    const seen = new Set<string>();
    let cursors: Record<string, number> = {};
    for (let pages = 0; ; pages++) {
      expect(pages).toBeLessThan(20);
      const page = await pull(sql, userId, cursors, { limit: 4 });
      expect(page.records.length + page.purged.length).toBeLessThanOrEqual(4);
      for (const r of page.records) {
        expect(seen.has(`${r.space_id}/${r.id}`)).toBe(false);
        seen.add(`${r.space_id}/${r.id}`);
      }
      cursors = page.cursors;
      if (!page.more) break;
    }
    for (const key of sent) expect(seen.has(key)).toBe(true);
    // Nothing is left after the last page.
    const again = await pull(sql, userId, cursors, { limit: 4 });
    expect(again.records).toEqual([]);
    expect(again.more).toBe(false);
  });

  it('cuts a page short at maxBytes, with at least one record, and goes on from there', async () => {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const { id: userId } = (await (await c.request('/api/me')).json()) as { id: string };
    const list = randomUUID();
    const records = [list, randomUUID(), randomUUID(), randomUUID()].map((id) => rec(list, id));
    expect((await c.json('/api/sync/push', 'POST', { records })).status).toBe(200);
    // Each ciphertext is 37 bytes: with 50, a second record starts within them, a third past.
    const seen: string[] = [];
    let cursors: Record<string, number> = {};
    for (let pages = 0; ; pages++) {
      expect(pages).toBeLessThan(10);
      const page = await pull(sql, userId, cursors, { limit: 100, maxBytes: 50 });
      expect(page.records.length).toBeLessThanOrEqual(2);
      seen.push(...page.records.map((r) => r.id));
      cursors = page.cursors;
      if (!page.more) break;
    }
    expect(seen.sort()).toEqual(records.map((r) => r.id).sort());
    // One record bigger than the limit still comes.
    const one = await pull(sql, userId, {}, { limit: 100, maxBytes: 1 });
    expect(one.records).toHaveLength(1);
    expect(one.more).toBe(true);
  });

  it('tells a client of the current epoch that is ahead of the database to start over, and only that one', async () => {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const { id: userId } = (await (await c.request('/api/me')).json()) as { id: string };
    const list = randomUUID();
    expect((await c.json('/api/sync/push', 'POST', { records: [rec(list, list)] })).status).toBe(
      200,
    );
    const first = await pull(sql, userId, {});
    expect(first.epoch).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.records).toHaveLength(1);
    expect(first.restart).toBeUndefined();
    // Seqs the database never handed out: it was restored from a dump, or a client made them up.
    const ahead = { [list]: Number.MAX_SAFE_INTEGER };
    // A client from before epochs can't start over, so it isn't told.
    const old = await pull(sql, userId, ahead);
    expect(old.restart).toBeUndefined();
    const told = await pull(sql, userId, ahead, { epoch: first.epoch });
    expect(told.restart).toBe(true);
    expect(told.records).toEqual([]);
    expect(told.more).toBe(false);
    // The epoch stays: one account's cursors can't make every device of every user start over.
    expect(told.epoch).toBe(first.epoch);
    expect((await pull(sql, userId, {}, { epoch: first.epoch })).epoch).toBe(first.epoch);
    // Over HTTP too.
    const res = await c.json('/api/sync/pull', 'POST', { cursors: ahead, epoch: first.epoch });
    expect(await res.json()).toMatchObject({ epoch: first.epoch, restart: true });
  });

  it('says it is a mirror only where ENSYDO_MIRROR is set (devices then drop their copy on a new epoch)', async () => {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const plain = await c.json('/api/sync/pull', 'POST', { cursors: {} });
    expect(await plain.json()).not.toHaveProperty('mirror');
    const mirror = new Client(createApp({ config: { ...testConfig, mirror: true }, sql }));
    await mirror.login(`user-${randomUUID()}`);
    const told = await mirror.json('/api/sync/pull', 'POST', { cursors: {} });
    expect(await told.json()).toMatchObject({ mirror: true });
  });
});
