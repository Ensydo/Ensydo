import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  formatHlc,
  PAYLOAD_SCHEMA,
  project,
  sectionGroups,
  subtasksWith,
  type LocalRecord,
} from '@ensydo/kernel';
import type { Task } from './tasks';
import {
  arrange,
  BOARD_GROUPINGS,
  groupings,
  SORTINGS,
  sortTasks,
  type ViewConfig,
} from './arrange';

/**
 * Vectors for the Rust core's board (`crates/ensydo-core/src/screens/board.rs`,
 * `tests/screens_board.rs`): a list's columns for each View option. Runs the web's real
 * `sectionGroups`, `arrange` (with `unpinned`, a board's) and `sortTasks` on a view `project`ed
 * from the records; what the workspace does between them (`model.svelte.ts` `boardGroup`,
 * `groups`, `listGroups` and `listDone`, `drag.svelte.ts` `boardGroups` and `orderedBoardGroups`,
 * `BoardColumn.svelte`'s sorting, `BoardView.svelte`'s Completed column) lives in Svelte, so
 * `boardOf` below follows it.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-board` in `apps/web`,
 * then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/board.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const TODAY = '2026-12-15';
/** Noon UTC: the same date in every zone the tests run in */
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const due = (n: number, time: string | null = null) => ({ date: day(n), time });

let seq = 0;
const record = (id: string, spaceId: string, payload: Record<string, unknown>) => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    // Each a little later than the one before: "last changed" has an order.
    t: formatHlc({ wall: NOW - 86_400_000 + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    ...payload,
  },
});
const task = (id: string, order: string, fields: Record<string, unknown> = {}, list = 'l') =>
  record(id, list, { type: 'item', fields: { kind: 'task', title: id, order, ...fields } });

/** One list with two sections, and every kind of task the options tell apart */
const RECORDS = [
  record('l', 'l', { type: 'list', fields: { name: 'L', order: 'a0', deletedAt: null } }),
  record('m', 'm', {
    type: 'list',
    fields: {
      name: 'M',
      order: 'a1',
      deletedAt: null,
      view: { group: 'priority', sort: 'title', dir: 'desc' },
    },
  }),
  record('s1', 'l', { type: 'section', fields: { name: 'One', order: 'a0' } }),
  record('s2', 'l', { type: 'section', fields: { name: 'Two', order: 'a1' } }),
  task('a', 'a0', { title: 'Écrire', priority: 2, tags: ['Work'], start: due(0) }),
  task('b', 'a1', { title: 'banana', priority: 0, deadline: due(-2) }),
  task('c', 'a2', { title: 'Apple', priority: 3, tags: ['work', 'home'], start: due(3, '09:00') }),
  task('d', 'a3', { title: '[zebra](https://zebra.example) z', start: due(30) }),
  task('e', 'a4', {
    title: 'cherry',
    priority: 1,
    tags: ['home'],
    pinnedAt: '2026-12-10T00:00:00.000Z',
  }),
  task('f', 'a5', { title: 'date', section: 's1', start: due(-4), deadline: due(1) }),
  task('g', 'a6', { title: 'Elder', section: 's1', priority: 2, deadline: due(6) }),
  task('h', 'a7', { title: 'fig', section: 's2', tags: ['Home'], start: due(7) }),
  task('i', 'a8', { title: 'grape', section: 'gone', priority: 1 }),
  task('j', 'a9', { title: 'honeydew', pinnedAt: '2026-12-09T00:00:00.000Z', section: 's2' }),
  task('k', 'b0', { title: 'kiwi', parent: 'c' }),
  task('n', 'b1', { title: 'nut', parent: 'c', completedAt: '2026-12-14T10:00:00.000Z' }),
  task('o', 'b2', { title: 'olive', parent: 'f', section: 's2' }),
  task('p', 'a35', { title: 'plum', completedAt: '2026-12-13T10:00:00.000Z', priority: 3 }),
  task('q', 'a55', {
    title: 'quince',
    section: 's1',
    completedAt: '2026-12-14T09:00:00.000Z',
    tags: ['Work'],
    deadline: due(-1),
  }),
  task('r', 'a65', { title: 'Raisin', completedAt: '2026-12-12T10:00:00.000Z', start: due(2) }),
  task('s', 'b3', { title: 'sloe', parent: 'r', completedAt: '2026-12-12T09:00:00.000Z' }),
  // A board whose tasks all have a section: no "No section" column, an empty section's column
  record('w', 'w', {
    type: 'list',
    fields: {
      name: 'W',
      order: 'a2',
      deletedAt: null,
      view: { group: 'section', sort: 'manual', dir: 'asc', done: 'hidden' },
    },
  }),
  record('w1', 'w', { type: 'section', fields: { name: 'Doing', order: 'a0' } }),
  record('w2', 'w', { type: 'section', fields: { name: 'Empty', order: 'a1' } }),
  task('w3', 'a2', { title: 'Wren', section: 'w1' }, 'w'),
  task('w4', 'a1', { title: 'wasp', section: 'w1', pinnedAt: '2026-12-11T00:00:00.000Z' }, 'w'),
  task('w5', 'a0', { title: 'Walnut', section: 'w1', priority: 3 }, 'w'),
  task('w6', 'a3', { title: 'whey', section: 'w1', completedAt: '2026-12-14T08:00:00.000Z' }, 'w'),
  // Open under a completed parent: on no board (`sectionGroups` drops it)
  task('w7', 'a4', { title: 'wick', parent: 'w6' }, 'w'),
  // Open under the completed r; pinned in another section than its parent f
  task('x', 'b4', { title: 'xigua', parent: 'r', section: 's1' }),
  task('y', 'b5', {
    title: 'yuzu',
    parent: 'f',
    section: 's2',
    pinnedAt: '2026-12-08T00:00:00.000Z',
  }),
  task('t', 'a0', { title: 'tangerine', priority: 1 }, 'm'),
  task('u', 'a1', { title: 'Ugli', priority: 1 }, 'm'),
  task('v', 'a2', { title: 'vanilla', priority: 2 }, 'm'),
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

type Board = {
  /** Each column's cards, and its rows: each card, then the subtasks under it, `[id, depth]` */
  columns: { key: string | null; ids: string[]; rows: [string, number][] }[];
  done: string[];
  doneColumn: boolean;
};

/** List `id` as a board with `config`: its columns' cards and its Completed column. */
function boardOf(
  view: ReturnType<typeof project>,
  id: string,
  config: ViewConfig,
  showDone: boolean,
): Board {
  const list = view.lists.find((l) => l.id === id)!;
  const listDone = list.done.filter((t) => !t.parent || !!view.tasks.get(t.parent)?.completedAt);
  const done = {
    done: listDone.map((t) => t.id),
    doneColumn: (config.done ?? 'column') === 'column' || showDone,
  };
  const known = new Set(list.sections.map((s) => s.id));
  /** `SubtaskRows`: by section only those in the card's section; completed ones with the chip */
  const under = (t: Task, bySection: boolean, depth: number): [string, number][] => {
    const all = view.subtasks.get(t.id) ?? [];
    return (bySection ? subtasksWith(t, all, known) : all)
      .filter((c) => !c.completedAt || showDone)
      .flatMap((c) => [[c.id, depth] as [string, number], ...under(c, bySection, depth + 1)]);
  };
  const column = (key: string | null, cards: readonly Task[], bySection: boolean) => ({
    key,
    ids: cards.map((t) => t.id),
    rows: cards.flatMap((t) => [[t.id, 0] as [string, number], ...under(t, bySection, 1)]),
  });
  const group = BOARD_GROUPINGS.includes(config.group) ? config.group : 'section';
  if (group !== 'section') {
    const groups = arrange(
      list.open.filter((t) => !t.parent),
      { ...config, group },
      { lists: view.lists, today: TODAY, unpinned: true },
    );
    return { columns: groups.map((g) => column(g.key, g.tasks, false)), ...done };
  }
  // `groups` on a board keeps pinned tasks in place; `boardGroups` drops an empty No section
  // when there are sections; `orderedBoardGroups` puts them in the sections' order.
  const groups = sectionGroups(list);
  const shown =
    !list.sections.length || groups[0]?.tasks.length ? groups : groups.filter((g) => g.section);
  const order = list.sections.map((s) => s.id);
  const ordered = shown.toSorted(
    (a, b) =>
      (a.section ? order.indexOf(a.section.id) : -1) -
      (b.section ? order.indexOf(b.section.id) : -1),
  );
  return {
    columns: ordered.map((g) =>
      column(
        g.section?.id ?? null,
        config.sort === 'manual'
          ? g.tasks
          : sortTasks(g.tasks, config.sort, config.dir, view.lists),
        true,
      ),
    ),
    ...done,
  };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('board.fixture.json', () => {
  it('holds how the web lays out a list as a board for each View option', () => {
    const view = project(RECORDS.map(local));
    const cases: { config: ViewConfig; showDone: boolean; board: Board }[] = [];
    // Every grouping a list has (`none`, which a board doesn't offer, falls back to sections)
    for (const group of groupings('list'))
      for (const sort of SORTINGS)
        for (const dir of ['asc', 'desc'] as const)
          for (const showDone of [false, true]) {
            const config = { group, sort, dir } as ViewConfig;
            cases.push({ config, showDone, board: boardOf(view, 'l', config, showDone) });
          }
    // Lists whose records chose their view: by priority; by section with the Completed column hidden
    const record = (id: string) => view.lists.find((l) => l.id === id)!.view as ViewConfig;
    const recorded = ['m', 'w'].map((id) => ({ id, board: boardOf(view, id, record(id), false) }));
    const now = { today: TODAY, records: RECORDS, cases, recorded };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
