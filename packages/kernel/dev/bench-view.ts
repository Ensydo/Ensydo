/**
 * The view at 1k, 10k and 100k tasks: built at once (`project`, what every change cost before the
 * view was kept up to date) against one change applied to a `ViewBuilder` (checking off a task,
 * editing a title, adding one), in Node, and the memory outside the JS heap (the WASM's) that the
 * first view took.
 *
 *   pnpm --filter @ensydo/kernel exec tsx dev/bench-view.ts
 */
import { project, ViewBuilder } from '../src/index.ts';
import type { LocalRecord } from '../src/types/sync/storage';

const t = '00000000100aa';
const f = <T>(v: T) => v;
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

const LIST = uuid(1);
const list = rec(LIST, LIST, {
  type: 'list',
  schema: 4,
  t,
  fields: { name: f('Inbox'), inbox: f(true), order: f('a0'), deletedAt: f(null) },
});
const task = (i: number, extra: Record<string, unknown> = {}) =>
  rec(uuid(1000 + i), LIST, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: f('task'),
      title: f(`Task ${i}`),
      body: f(i % 3 ? '' : 'Some details'),
      completedAt: f(
        i % 3 === 0 ? `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00Z` : null,
      ),
      deletedAt: f(null),
      order: f(`a${String(i).padStart(6, '0')}`),
      ...extra,
    },
  });

const time = (fn: () => void, runs = 5) => {
  fn();
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    fn();
    ms.push(performance.now() - s);
  }
  return ms.sort((a, b) => a - b)[Math.floor(runs / 2)]!.toFixed(2);
};

for (const n of [1_000, 10_000, 100_000]) {
  const records = [list, ...Array.from({ length: n }, (_, i) => task(i))];
  const builder = new ViewBuilder();
  const held = process.memoryUsage().external;
  const s = performance.now();
  builder.reset(records);
  const first = (performance.now() - s).toFixed(0);
  const mb = ((process.memoryUsage().external - held) / 1024 ** 2).toFixed(0);
  // (After the builder: WASM memory grows and never shrinks.)
  const full = time(() => project(records), 3);
  let k = 0;
  const check = time(() => {
    const i = 1 + 3 * (k++ % 1000);
    builder.update([task(i, { completedAt: f('2026-10-18T09:00:00Z') })]);
  }, 21);
  const edit = time(
    () => builder.update([task(2 + 3 * (k++ % 1000), { title: f(`Edited ${k}`) })]),
    21,
  );
  const add = time(() => builder.update([task(n + k++)]), 21);
  console.log(
    `${n} tasks: project ${full} ms | builder first ${first} ms (${mb} MB more), check off ${check} ms, edit ${edit} ms, add ${add} ms`,
  );
}
