import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  formatHlc,
  PAYLOAD_SCHEMA,
  pinnedTasks,
  project,
  sectionGroups,
  type LocalRecord,
} from '@ensydo/kernel';
import { arrange, groupings, SORTINGS, sortTasks, type ViewConfig } from './arrange';
import type { Task } from './tasks';

/**
 * Vectors for the Rust core's list screen (`crates/ensydo-core/src/screens/list.rs` and
 * `arrange.rs`, `tests/screens_list_options.rs`): a list's tasks as each View option and each
 * way of the Completed chip lays them out. Runs the web's real `arrange`, `sortTasks`,
 * `sectionGroups` and `pinnedTasks` on a view `project`ed from the records; what the workspace
 * model and `SectionListView.svelte` do between them (`listDone`, `listGroups`, `rowsOf`,
 * `doneBySection`) lives in Svelte, so `laidOut` below follows it.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-arrange` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/arrange.fixture.json`;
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

type DoneMode = 'off' | 'inline' | 'section';
/** What the Rust screen gives for a case: top-level rows by part, or the groups */
type Laid =
  | { rows: { id: string; section: string | null; pinned: boolean }[] }
  | { groups: { key: string; ids: string[] }[] };

/**
 * `model.svelte.ts` (`listDone`, `listGroups`, `groups`, `listPinned`) and
 * `SectionListView.svelte` (`doneBySection`, `rowsOf`) for list `id`: its top-level tasks.
 */
function laidOut(
  view: ReturnType<typeof project>,
  id: string,
  config: ViewConfig,
  mode: DoneMode,
): Laid {
  const list = view.lists.find((l) => l.id === id)!;
  const listDone = list.done.filter((t) => !t.parent || !!view.tasks.get(t.parent)?.completedAt);
  const ctx = { lists: view.lists, today: TODAY };
  if (config.group !== 'section') {
    const groups = arrange(
      [...list.open.filter((t) => !t.parent), ...(mode === 'inline' ? listDone : [])],
      config,
      ctx,
    );
    return { groups: groups.map((g) => ({ key: g.key, ids: g.tasks.map((t) => t.id) })) };
  }
  const known = new Set(list.sections.map((s) => s.id));
  const doneBy = new Map<string, Task[]>();
  if (mode === 'inline')
    for (const t of listDone) {
      const key = t.section && known.has(t.section) ? t.section : '';
      doneBy.set(key, [...(doneBy.get(key) ?? []), t]);
    }
  // (`listPinned`: top-level tasks and subtasks apart from their parent, as `sectionGroups` has)
  const top = new Set(sectionGroups(list).flatMap((g) => g.tasks));
  const pinned = pinnedTasks(list.open.filter((t) => top.has(t)));
  const rows: { id: string; section: string | null; pinned: boolean }[] = pinned.map((t) => ({
    id: t.id,
    section: null,
    pinned: true,
  }));
  for (const g of sectionGroups(list)) {
    const open = g.tasks.filter((t) => !t.pinnedAt);
    const done = doneBy.get(g.section?.id ?? '') ?? [];
    const shown =
      config.sort !== 'manual'
        ? sortTasks([...open, ...done], config.sort, config.dir, view.lists)
        : !done.length
          ? open
          : [...open, ...done].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    for (const t of shown) rows.push({ id: t.id, section: g.section?.id ?? null, pinned: false });
  }
  return { rows };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('arrange.fixture.json', () => {
  it('holds how the web lays out a list for each View option and Completed chip', () => {
    const view = project(RECORDS.map(local));
    const cases: { config: ViewConfig; mode: DoneMode; laid: Laid }[] = [];
    for (const group of groupings('list'))
      for (const sort of SORTINGS)
        for (const dir of ['asc', 'desc'] as const)
          for (const mode of ['off', 'inline', 'section'] as const) {
            const config = { group, sort, dir } as ViewConfig;
            cases.push({ config, mode, laid: laidOut(view, 'l', config, mode) });
          }
    // A list whose record chose its view (priority, by title, Z to A)
    const recorded = laidOut(view, 'm', { group: 'priority', sort: 'title', dir: 'desc' }, 'off');
    const now = { today: TODAY, records: RECORDS, cases, recorded };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
