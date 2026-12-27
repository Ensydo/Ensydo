import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  doneTasks,
  formatHlc,
  inUpcoming,
  PAYLOAD_SCHEMA,
  project,
  taggedTasks,
  taggedWithin,
  tagKey,
  todayDone,
  todayTasks,
  upcomingTasks,
  type LocalRecord,
  type View,
} from '@ensydo/kernel';
import {
  arrange,
  arrangeToday,
  defaultBoardConfig,
  groupings,
  SMART_BOARD_GROUPINGS,
  SORTINGS,
  type ViewConfig,
} from './arrange';
import type { Task } from './tasks';

/**
 * Vectors for the Rust core's smart view boards (`crates/ensydo-core/src/screens/smart_board.rs`,
 * `tests/screens_smart_board.rs`, Sk7dTdLv): Today, Upcoming and a tag's view as a board, for
 * every grouping a board offers, sorting, direction and the Completed chip. Runs the web's real
 * `todayTasks`, `todayDone`, `upcomingTasks`, `taggedTasks`, `doneTasks`, `arrangeToday` and
 * `arrange` on a `project`ed view; what the workspace does between them (`model.svelte.ts`
 * `config` with a board's "by list" for an ungrouped view, `smartShown` and `smartGroups`;
 * `BoardView.svelte`'s columns, `SubtaskRows.svelte` under each card) lives in Svelte, so
 * `boardOf` below follows it.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-smart-board` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/smart-board.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const ME = 'u1';
const TAG = 'work';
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
  task('a', 'l', 'a0', { priority: 2, tags: ['Work'], start: due(0), title: 'Zebra' }),
  task('b', 'm', 'a0', { start: due(0), tags: ['home'], title: 'apple' }),
  task('c', 'l', 'a1', { priority: 3, start: { date: day(0), time: '09:00' }, title: 'Mango' }),
  task('d', 'm', 'a1', { deadline: due(0), priority: 1, tags: ['work'], title: 'banana' }),
  // Overdue
  task('e', 'l', 'a2', { start: due(-3), priority: 1, tags: ['Work'], title: 'Kiwi' }),
  task('f', 'm', 'a2', { deadline: due(-1), tags: ['Work'], title: 'cherry' }),
  // This evening
  task('i', 'l', 'a4', { start: due(0), evening: true, priority: 2, title: 'fig' }),
  task('j', 'm', 'a4', { start: due(0), evening: true, tags: ['work'], title: 'Grape' }),
  // Pinned
  task('k', 'l', 'a5', { start: due(0), pinnedAt: '2026-12-10T00:00:00.000Z', title: 'pinned' }),
  task('n', 'm', 'a5', {
    start: due(2),
    pinnedAt: '2026-12-09T00:00:00.000Z',
    tags: ['work/x'],
    title: 'Pin2',
  }),
  // Upcoming
  task('o', 'l', 'a6', { start: due(1), priority: 1, tags: ['Work'], title: 'Olive' }),
  task('p', 'm', 'a6', { deadline: due(3), priority: 3, title: 'peach' }),
  task('r', 'm', 'a7', { start: due(12), tags: ['home', 'work'], title: 'raisin' }),
  // The tag only: no dates
  task('t', 'l', 'a9', { tags: ['work'], title: 'tangerine' }),
  // Subtasks: under their parent's card (the open ones; the completed ones with the chip on),
  // and as cards of their own where the view picks them
  task('sa', 'l', 'b0', { parent: 'a', start: due(0), title: 'sub a' }),
  task('sb', 'l', 'b1', { parent: 'a', title: 'sub b' }),
  task('sc', 'l', 'b2', { parent: 'sb', title: 'sub of sub' }),
  task('sd', 'l', 'b3', { parent: 'a', completedAt: DONE(0), title: 'sub done' }),
  task('st', 'l', 'b4', { parent: 't', tags: ['work'], title: 'sub t' }),
  // Completed: today (Today's), on other days (Upcoming's, the tag's)
  task('w', 'l', 'b5', {
    start: due(0),
    completedAt: DONE(0),
    priority: 2,
    tags: ['work'],
    title: 'Walnut',
  }),
  task('x', 'm', 'b1', { start: due(0), evening: true, completedAt: DONE(0), title: 'xigua' }),
  task('y', 'l', 'b6', { start: due(4), completedAt: DONE(-1), tags: ['Work'], title: 'Yam' }),
  task('z', 'm', 'b2', { deadline: due(2), completedAt: DONE(-2), title: 'zucchini' }),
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

type Kind = 'today' | 'upcoming' | 'tag';

/** A card's rows: the task, then its subtasks under it (`SubtaskRows.svelte`), `[id, depth]` */
function card(view: View, t: Task, showDone: boolean, depth = 0): [string, number][] {
  const kids = (view.subtasks.get(t.id) ?? []).filter((c) => !c.completedAt || showDone);
  return [[t.id, depth], ...kids.flatMap((c) => card(view, c, showDone, depth + 1))];
}

/** `model.svelte.ts` `config`, `smartTasks`, `viewDone`, `smartShown` and `smartGroups` on a board */
function boardOf(view: View, kind: Kind, stored: ViewConfig, showDone: boolean) {
  // A smart view's board is columns: ungrouped, a column per list.
  const config = stored.group === 'none' ? { ...stored, group: 'list' as const } : stored;
  const tasks =
    kind === 'today'
      ? todayTasks(view, TODAY)
      : kind === 'upcoming'
        ? upcomingTasks(view, TODAY)
        : taggedTasks(view, TAG, TODAY);
  const viewDone: Task[] =
    kind === 'today'
      ? todayDone(view, TODAY)
      : kind === 'upcoming'
        ? doneTasks(view, (t) => inUpcoming(t, TODAY), `upcoming\n${TODAY}`)
        : doneTasks(view, (t) => taggedWithin(t, TAG), `tag\n${tagKey(TAG)}`);
  // (A board has no Completed section: shown, they're in its columns.)
  const shown = showDone && viewDone.length ? [...tasks, ...viewDone] : tasks;
  const ctx = { lists: view.lists, today: TODAY };
  // (Overdue's place is a list layout's choice: the board has no control for it.)
  const board = { ...config, overdue: undefined };
  const groups = kind === 'today' ? arrangeToday(shown, board, ctx) : arrange(shown, board, ctx);
  return {
    columns: groups
      .filter((g) => g.tasks.length)
      .map((g) => ({ key: g.key, rows: g.tasks.flatMap((t) => card(view, t, showDone)) })),
    doneCount: viewDone.length,
  };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('smart-board.fixture.json', () => {
  it('holds how the web lays out Today, Upcoming and a tag as a board', () => {
    const view = project(RECORDS.map(local), { me: () => ME });
    expect(groupings('smart-board')).toEqual(SMART_BOARD_GROUPINGS);
    const cases: { view: Kind; config: ViewConfig; showDone: boolean; board: unknown }[] = [];
    for (const kind of ['today', 'upcoming', 'tag'] as const) {
      const start = defaultBoardConfig(kind);
      for (const showDone of [false, true])
        cases.push({
          view: kind,
          config: start,
          showDone,
          board: boardOf(view, kind, start, showDone),
        });
      for (const group of SMART_BOARD_GROUPINGS)
        for (const sort of SORTINGS)
          for (const dir of ['asc', 'desc'] as const) {
            const config: ViewConfig = { group, sort, dir };
            for (const showDone of [false, true])
              cases.push({
                view: kind,
                config,
                showDone,
                board: boardOf(view, kind, config, showDone),
              });
          }
    }
    const now = { today: TODAY, me: ME, tag: TAG, records: RECORDS, cases };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
