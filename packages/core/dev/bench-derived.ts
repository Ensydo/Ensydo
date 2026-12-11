/**
 * What the web app works out after each change, besides the view: the tags with their counts,
 * Today and the reminders (the badge's ±7 days), at 5k and 100k tasks in 20 lists, most of them
 * completed: for a title edit (of a task without and with a reminder) and checking a task off.
 *
 *   pnpm --filter @ensydo/core exec tsx dev/bench-derived.ts
 */
import { localDate } from '../src/dates';
import { reminderTimeline } from '../src/reminders';
import type { LocalRecord } from '../src/sync/storage';
import { allTags, todayTasks } from '../src/tasks';
import { ViewBuilder } from '../src/view';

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

const LISTS = 20;
const lists = Array.from({ length: LISTS }, (_, i) =>
  rec(uuid(i + 1), uuid(i + 1), {
    type: 'list',
    schema: 4,
    t,
    fields: {
      name: f(i ? `List ${i}` : 'Inbox'),
      inbox: f(i === 0),
      order: f(`a${i}`),
      deletedAt: f(null),
    },
  }),
);
const DAY = 86_400_000;
const now = Date.now();
const date = (days: number) => localDate(new Date(now + days * DAY));
const task = (i: number, extra: Record<string, unknown> = {}) => {
  const open = i % 7 === 0;
  const dated = i % 5 === 0;
  const space = uuid(1 + (i % LISTS));
  return rec(uuid(1000 + i), space, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: f('task'),
      title: f(`Task ${i}`),
      body: f(i % 3 ? '' : 'Some details'),
      completedAt: f(open ? null : new Date(now - (i % 90) * DAY).toISOString()),
      deletedAt: f(null),
      order: f(`a${String(i).padStart(6, '0')}`),
      tags: f(i % 4 === 0 ? [['work', 'home', 'errand', 'later'][i % 3]!] : []),
      start: f(dated ? { date: date((i % 20) - 6), time: i % 2 ? '09:30' : null } : null),
      reminders: f(dated ? [0] : []),
      ...extra,
    },
  });
};

const time = (fn: () => void, runs = 21) => {
  fn();
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    fn();
    ms.push(performance.now() - s);
  }
  return ms.sort((a, b) => a - b)[Math.floor(runs / 2)]!.toFixed(2);
};

for (const n of [5_000, 100_000]) {
  const byId = new Map<string, LocalRecord>();
  for (const r of [...lists, ...Array.from({ length: n }, (_, i) => task(i))]) byId.set(r.id, r);
  const builder = new ViewBuilder();
  builder.reset(byId.values());
  let k = 0;
  // One change as the web app reads it: the record, the records array, the view.
  const change = (r: LocalRecord) => {
    byId.set(r.id, r);
    return { records: [...byId.values()], view: builder.update([r]) };
  };
  // Open tasks are those with i % 7 === 0, with a reminder also i % 5 === 0.
  const edits = {
    'edit title': () => task(7 * (5 * (k % 100) + 1), { title: f(`Edited ${k++}`) }),
    'edit title (has a reminder)': () => task(35 * (k % 100), { title: f(`Edited ${k++}`) }),
    'check off and on': () =>
      task(7 * (5 * (k % 100) + 1), {
        completedAt: f(k++ % 2 ? null : new Date(now).toISOString()),
      }),
  };
  const today = localDate();
  // What the app works out again after the change: its derivations rerun when what they read
  // is a new object (the reminders' records: the view's reminderRecords, where all were once).
  let last: unknown;
  const derive = (s: ReturnType<typeof change>) => {
    allTags(s.view);
    todayTasks(s.view, today);
    const records = s.view.reminderRecords ?? s.records;
    if (records !== last) reminderTimeline(records, now - 7 * DAY, now + 7 * DAY, now);
    last = records;
  };
  const out = [`${n} tasks:`];
  for (const [name, next] of Object.entries(edits)) {
    let s = change(next());
    derive(s);
    const view = time(() => (s = change(next())));
    const all = time(() => derive(change(next())));
    out.push(`${name} ${view} (view) / ${all} ms (with what's derived)`);
  }
  console.log(out.join(' | '));
}
