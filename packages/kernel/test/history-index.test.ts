import { describe, expect, it } from 'vitest';
import { HistoryIndex, historyEvents } from '@ensydo/kernel';
import type { HistoryEvent } from '../src/types/history';
import type { LocalRecord } from '../src/types/sync/storage';

/**
 * HistoryIndex (BEzRHnfq): kept up to date change by change, it must always say what
 * historyEvents says of all records, and work out only what a change touches.
 */

const rec = (id: string, spaceId: string, payload: unknown) =>
  ({
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload,
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  }) as LocalRecord;

const T0 = Date.UTC(2026, 10, 1);
/** An HLC stamp at `ms` */
const hlc = (ms: number) => `${ms.toString(16).padStart(12, '0')}0000`;
const iso = (ms: number) => new Date(ms).toISOString();

const item = (id: string, space: string, f: Record<string, unknown>, at = T0) =>
  rec(id, space, {
    type: 'item',
    schema: 4,
    t: hlc(at),
    fields: { kind: 'task', title: id, order: 'a', deletedAt: null, ...f },
  });
const list = (id: string, f: Record<string, unknown> = {}, at = T0) =>
  rec(id, id, {
    type: 'list',
    schema: 4,
    t: hlc(at),
    fields: { name: id, order: 'a', deletedAt: null, ...f },
  });
const comment = (id: string, space: string, on: string, at: number, deletedAt?: string) =>
  rec(id, space, {
    type: 'comment',
    schema: 4,
    t: hlc(at),
    fields: {
      item: on,
      author: 'bob',
      body: 'hi',
      createdAt: iso(at),
      deletedAt: deletedAt ?? null,
    },
  });
const chunk = (id: string, space: string, entries: Record<string, unknown>[], by = 'bob') =>
  rec(id, space, { type: 'log', schema: 4, by, t: hlc(T0), entries });

const opts = { me: 'me', shared: (id: string) => id === 'L2' };
const plain = (events: HistoryEvent[]) => JSON.parse(JSON.stringify(events)) as unknown;

/** A small random generator, so a failing seed can be run again */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

describe('HistoryIndex', () => {
  it('says what historyEvents says after every change, however records come and go', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
      const ITEMS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'];
      const SPACES = ['L1', 'L2'];
      const KINDS = ['created', 'completed', 'deleted', 'moved', 'set', 'reopened'];
      const random = (): LocalRecord => {
        const at = T0 + Math.floor(r() * 50) * 60_000;
        const space = pick(SPACES);
        switch (Math.floor(r() * 5)) {
          case 0:
          case 1: {
            const id = pick(ITEMS);
            const f: Record<string, unknown> = {};
            if (r() < 0.4) f.completedAt = iso(at + 1000);
            if (r() < 0.3) f.assignee = 'me';
            if (r() < 0.3) f.assignedBy = 'bob';
            if (r() < 0.2) f.deletedAt = iso(at + 2000);
            // Moved: it was another task before (sometimes a chain of moves)
            if (r() < 0.15) f.formerIds = [pick(ITEMS.filter((i) => i !== id))];
            return item(id, space, f, at);
          }
          case 2:
            return comment(
              `c${Math.floor(r() * 4)}`,
              space,
              pick(ITEMS),
              at,
              r() < 0.2 ? iso(at) : undefined,
            );
          case 3: {
            const entries = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
              const k = pick(KINDS);
              return {
                at: at + Math.floor(r() * 9999),
                item: pick(ITEMS),
                k,
                ...(k === 'set' ? { f: pick(['title', 'assignee']), new: 'x' } : {}),
              };
            });
            return chunk(`log${Math.floor(r() * 4)}`, space, entries);
          }
          default:
            return list(space, r() < 0.3 ? { archivedAt: iso(at) } : {}, at);
        }
      };
      const records = new Map<string, LocalRecord>();
      for (let i = 0; i < 10; i++) {
        const x = random();
        records.set(x.id, x);
      }
      const index = new HistoryIndex(opts).reset(records.values());
      for (let step = 0; step < 40; step++) {
        const changed: LocalRecord[] = [];
        const removed: string[] = [];
        for (let k = 1 + Math.floor(r() * 3); k > 0; k--) {
          if (r() < 0.2 && records.size) {
            const id = pick([...records.keys()]);
            records.delete(id);
            removed.push(id);
          } else {
            // (Not back in the read that removed it: the web's reads can't do that, and a task
            // whose former ID two tasks name gets the one later in the records.)
            const x = random();
            if (removed.includes(x.id)) continue;
            records.set(x.id, x);
            changed.push(x);
          }
        }
        // (A record changed and then removed in one read only counts as removed.)
        index.update(
          changed.filter((x) => records.get(x.id) === x),
          removed,
        );
        const want = historyEvents(records.values(), opts);
        expect(plain(index.events), `seed ${seed}, step ${step}`).toEqual(plain(want));
        for (const id of ITEMS)
          expect(plain(index.of(id)), `seed ${seed}, step ${step}, ${id}`).toEqual(
            plain(want.filter((e) => e.item === id)),
          );
      }
    }
  });

  it('works out only the records a change touches', () => {
    const records = [list('L1')];
    for (let i = 0; i < 1000; i++) records.push(item(`t${i}`, 'L1', {}));
    for (let i = 0; i < 1000; i++) records.push(comment(`c${i}`, 'L1', `t${i}`, T0 + i));
    const index = new HistoryIndex(opts).reset(records);
    expect(index.built).toBe(2001);
    const events = index.events;
    const own = index.of('t5');

    // A task's title edited: only that task
    index.built = 0;
    index.update([item('t7', 'L1', { title: 'Renamed' })]);
    expect(index.built).toBe(1);
    // Its events are the same as before: so are the arrays
    expect(index.events).toBe(events);
    expect(index.of('t5')).toBe(own);

    // Checked off: a new event, the task's own list changes, others stay
    index.update([item('t5', 'L1', { completedAt: iso(T0 + 5000) })]);
    expect(index.built).toBe(2);
    expect(index.events).not.toBe(events);
    expect(index.events[0]).toMatchObject({ item: 't5', kind: 'completed' });
    expect(index.of('t5').map((e) => e.kind)).toEqual(['completed', 'comment', 'created']);
    expect(index.of('t6')).toHaveLength(2);

    // A chunk that now tells t9's creation: the chunk and t9 (its own "created" goes)
    index.built = 0;
    index.update([chunk('log1', 'L1', [{ at: T0 + 9000, item: 't9', k: 'created' }])]);
    expect(index.built).toBe(2);
    expect(index.of('t9').filter((e) => e.kind === 'created')).toHaveLength(1);
    expect(index.of('t9').find((e) => e.kind === 'created')!.key).toBe('log1:0');

    // A comment removed: nothing else is worked out
    index.built = 0;
    index.update([], ['c3']);
    expect(index.built).toBe(0);
    expect(index.of('t3').map((e) => e.kind)).toEqual(['created']);
  });
});
