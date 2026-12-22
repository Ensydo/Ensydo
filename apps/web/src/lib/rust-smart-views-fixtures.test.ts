import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assignedTasks,
  doneTasks,
  formatHlc,
  inUpcoming,
  PAYLOAD_SCHEMA,
  project,
  todayDone,
  todayTasks,
  upcomingTasks,
  type LocalRecord,
  type View,
} from '@ensydo/kernel';
import {
  arrange,
  arrangeToday,
  defaultConfig,
  groupings,
  SORTINGS,
  type ViewConfig,
} from './arrange';
import type { Task } from './tasks';

/**
 * Vectors for the Rust core's Today, Upcoming and Assigned as View options arrange them
 * (`crates/ensydo-core/src/screens/today.rs`, `upcoming.rs`, `views.rs`;
 * `tests/screens_smart_views.rs`, 4jaNp1Lu): every grouping, sorting, direction and way of the
 * Completed chip, and Today's Overdue places. Runs the web's real `todayTasks`, `todayDone`,
 * `upcomingTasks`, `assignedTasks`, `doneTasks`, `arrangeToday` and `arrange` on a `project`ed
 * view; what the workspace model does between them (`smartTasks`, `viewDone`, `smartShown`,
 * `smartGroups`) lives in Svelte, so `laidOut` below follows it.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-smart-views` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/smart-views.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const ME = 'u1';
const TODAY = '2026-12-15';
/** Noon UTC: the same date in every zone the tests run in */
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const due = (n: number) => ({ date: day(n), time: null });

let seq = 0;
const record = (id: string, spaceId: string, payload: Record<string, unknown>) => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    t: formatHlc({ wall: NOW - 86_400_000 + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    ...payload,
  },
});
const list = (id: string, order: string) =>
  record(id, id, { type: 'list', fields: { name: id.toUpperCase(), order, deletedAt: null } });
const task = (id: string, l: string, order: string, fields: Record<string, unknown> = {}) =>
  record(id, l, { type: 'item', fields: { kind: 'task', title: id, order, ...fields } });
/** Completed on day `n` from today, mid-morning UTC (the same day in Berlin) */
const DONE = (n: number) => `${day(n)}T09:00:00.000Z`;

const RECORDS = [
  list('l', 'a0'),
  list('m', 'a1'),
  // Today: starting today, at different priorities, tags and titles
  task('a', 'l', 'a0', {
    priority: 2,
    tags: ['Work'],
    start: due(0),
    assignee: ME,
    title: 'Zebra',
  }),
  task('b', 'm', 'a0', { start: due(0), tags: ['home'], title: 'apple' }),
  task('c', 'l', 'a1', { priority: 3, start: { date: day(0), time: '09:00' }, title: 'Mango' }),
  task('d', 'm', 'a1', { deadline: due(0), priority: 1, assignee: ME, title: 'banana' }),
  // Overdue: a start or a deadline on an earlier day
  task('e', 'l', 'a2', { start: due(-3), priority: 1, title: 'Kiwi' }),
  task('f', 'm', 'a2', { deadline: due(-1), tags: ['Work'], title: 'cherry' }),
  task('g', 'l', 'a3', { start: due(-5), deadline: due(-2), priority: 3, title: 'date' }),
  task('h', 'm', 'a3', { start: due(-1), priority: 2, assignee: ME, title: 'Elder' }),
  // This evening
  task('i', 'l', 'a4', { start: due(0), evening: true, priority: 2, title: 'fig' }),
  task('j', 'm', 'a4', { start: due(0), evening: true, tags: ['home'], title: 'Grape' }),
  // Pinned
  task('k', 'l', 'a5', { start: due(0), pinnedAt: '2026-12-10T00:00:00.000Z', title: 'pinned' }),
  task('n', 'm', 'a5', { start: due(2), pinnedAt: '2026-12-09T00:00:00.000Z', title: 'Pin2' }),
  // Upcoming: later days, past the week, deadlines
  task('o', 'l', 'a6', { start: due(1), priority: 1, tags: ['Work'], title: 'Olive' }),
  task('p', 'm', 'a6', { deadline: due(3), priority: 3, assignee: ME, title: 'peach' }),
  task('q', 'l', 'a7', { start: due(3), title: 'Quince' }),
  task('r', 'm', 'a7', { start: due(12), tags: ['home'], title: 'raisin' }),
  task('s', 'l', 'a8', { start: due(2), deadline: due(6), priority: 2, title: 'Sloe' }),
  // Neither: no dates (Assigned only), Someday
  task('t', 'l', 'a9', { assignee: ME, tags: ['work'], title: 'tangerine' }),
  task('u', 'm', 'a8', { someday: true, assignee: ME, title: 'Ugli' }),
  task('v', 'l', 'b0', { assignee: 'u2', start: due(0), title: 'other' }),
  // Completed: today (Today's), on other days (Upcoming's and Assigned's)
  task('w', 'l', 'b1', { start: due(0), completedAt: DONE(0), priority: 2, title: 'Walnut' }),
  task('x', 'm', 'b1', { start: due(0), evening: true, completedAt: DONE(0), title: 'xigua' }),
  task('y', 'l', 'b2', { start: due(4), completedAt: DONE(-1), assignee: ME, title: 'Yam' }),
  task('z', 'm', 'b2', { deadline: due(2), completedAt: DONE(-2), title: 'zucchini' }),
  task('za', 'm', 'b3', { start: due(0), completedAt: DONE(-1), title: 'yesterday' }),
  // A subtask shows as a row of its own
  task('sub', 'l', 'b3', { parent: 'a', start: due(0), title: 'sub' }),
  // Archived: its tasks are in none of the views
  record('zz', 'zz', {
    type: 'list',
    fields: { name: 'ZZ', order: 'a2', deletedAt: null, archivedAt: '2026-12-01T00:00:00.000Z' },
  }),
  task('zz1', 'zz', 'a0', { start: due(0), assignee: ME }),
];

const local = (r: (typeof RECORDS)[number]): LocalRecord =>
  ({
    ...r,
    keyId: `${r.spaceId}:1`,
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  }) as unknown as LocalRecord;

type Kind = 'today' | 'upcoming' | 'assigned';
type DoneMode = 'off' | 'inline' | 'section';

/** `model.svelte.ts` `smartTasks`, `viewDone`, `smartShown` and `smartGroups` for a view */
function laidOut(view: View, kind: Kind, config: ViewConfig, mode: DoneMode) {
  const tasks =
    kind === 'today'
      ? todayTasks(view, TODAY)
      : kind === 'upcoming'
        ? upcomingTasks(view, TODAY)
        : assignedTasks(view, ME, () => true);
  const viewDone: Task[] =
    kind === 'today'
      ? todayDone(view, TODAY)
      : kind === 'upcoming'
        ? doneTasks(view, (t) => inUpcoming(t, TODAY), `upcoming\n${TODAY}`)
        : doneTasks(view, (t) => t.assignee === ME);
  const shown = mode === 'inline' && viewDone.length ? [...tasks, ...viewDone] : tasks;
  const ctx = { lists: view.lists, today: TODAY };
  const groups = kind === 'today' ? arrangeToday(shown, config, ctx) : arrange(shown, config, ctx);
  return {
    groups: groups.map((g) => ({ key: g.key, ids: g.tasks.map((t) => t.id) })),
    done: viewDone.map((t) => t.id),
  };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('smart-views.fixture.json', () => {
  it('holds how the web arranges Today, Upcoming and Assigned', () => {
    const view = project(RECORDS.map(local), { me: () => ME });
    const cases: { view: Kind; config: ViewConfig; mode: DoneMode; laid: unknown }[] = [];
    for (const kind of ['today', 'upcoming', 'assigned'] as const) {
      const start = defaultConfig(kind);
      for (const mode of ['off', 'inline', 'section'] as const)
        cases.push({ view: kind, config: start, mode, laid: laidOut(view, kind, start, mode) });
      for (const group of groupings(kind))
        for (const sort of SORTINGS)
          for (const dir of ['asc', 'desc'] as const)
            for (const overdue of kind === 'today' ? [undefined, 'top', 'bottom'] : [undefined]) {
              const config = { group, sort, dir, ...(overdue ? { overdue } : {}) } as ViewConfig;
              // Completed among the open ones in every grouping, by date and in dragged order
              const inline = sort === 'manual' || sort === 'due';
              for (const mode of inline ? (['off', 'inline'] as const) : (['off'] as const))
                cases.push({ view: kind, config, mode, laid: laidOut(view, kind, config, mode) });
            }
    }
    const now = { today: TODAY, me: ME, records: RECORDS, cases };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
