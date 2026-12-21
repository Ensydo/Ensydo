/**
 * The activity history after one change (BEzRHnfq): worked out again from all records, as Activity,
 * For you and a task's history did before the history index, against HistoryIndex kept up to date. At 1k
 * and 100k tasks, each with a comment and a log chunk per 10 tasks; counts the records whose events
 * were worked out (exact) and the time (the machine's timings vary a lot: compare counts).
 *
 *   pnpm --filter @ensydo/kernel exec tsx dev/bench-history.ts
 */
import { HistoryIndex, historyEvents } from '../src/index.ts';
import type { LocalRecord } from '../src/types/sync/storage';

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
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
const T0 = Date.UTC(2026, 9, 1);
const hlc = (ms: number) => `${ms.toString(16).padStart(12, '0')}0000`;
const LISTS = 20;
const space = (i: number) => uuid(1 + (i % LISTS));
const task = (i: number, extra: Record<string, unknown> = {}) =>
  rec(uuid(1_000_000 + i), space(i), {
    type: 'item',
    schema: 4,
    t: hlc(T0 + i * 1000),
    fields: {
      kind: 'task',
      title: `Task ${i}`,
      order: 'a',
      deletedAt: null,
      completedAt: i % 7 ? new Date(T0 + i * 2000).toISOString() : null,
      ...extra,
    },
  });
const records = (n: number) => {
  const out: LocalRecord[] = [];
  for (let l = 0; l < LISTS; l++)
    out.push(
      rec(uuid(1 + l), uuid(1 + l), {
        type: 'list',
        schema: 4,
        t: hlc(T0),
        fields: { name: `List ${l}`, order: 'a', deletedAt: null },
      }),
    );
  for (let i = 0; i < n; i++) {
    out.push(task(i));
    out.push(
      rec(uuid(3_000_000 + i), space(i), {
        type: 'comment',
        schema: 4,
        t: hlc(T0 + i),
        fields: {
          item: uuid(1_000_000 + i),
          author: 'bob',
          body: 'hi',
          createdAt: new Date(T0 + i * 500).toISOString(),
        },
      }),
    );
    if (i % 10 === 0)
      out.push(
        rec(uuid(5_000_000 + i), space(i), {
          type: 'log',
          schema: 4,
          by: 'bob',
          t: hlc(T0),
          entries: Array.from({ length: 10 }, (_, k) => ({
            at: T0 + (i + k) * 3000,
            item: uuid(1_000_000 + i + k),
            k: 'set',
            f: 'title',
            new: `Title ${k}`,
          })),
        }),
      );
  }
  return out;
};

const median = (ms: number[]) => ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)]!.toFixed(2);
const opts = { me: 'me', shared: (id: string) => id === uuid(2) };

for (const n of [1_000, 100_000]) {
  const all = records(n);
  const byId = new Map(all.map((r) => [r.id, r]));
  const index = new HistoryIndex(opts).reset(all);
  index.of(uuid(1_000_000)); // (A task's history is open.)
  let k = 0;
  const change = () => {
    const i = 7 * (k % 100) + 1;
    const r = task(i, { completedAt: k++ % 2 ? null : new Date(T0 + 9e9).toISOString() });
    byId.set(r.id, r);
    return r;
  };
  const before: number[] = [];
  const after: number[] = [];
  let builtAfter = 0;
  for (let run = 0; run < 21; run++) {
    const r = change();
    let s = performance.now();
    historyEvents(byId.values(), opts);
    before.push(performance.now() - s);
    index.built = 0;
    s = performance.now();
    index.update([r]);
    index.of(r.id);
    after.push(performance.now() - s);
    builtAfter = index.built;
  }
  console.log(
    `${n} tasks (${all.length} records): check-off ${median(before)} ms, all ${all.length} ` +
      `records worked out → ${median(after)} ms, ${builtAfter} worked out (HistoryIndex)`,
  );
}
