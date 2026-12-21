import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  anytimeTasks,
  doneTasks,
  filterTasks,
  formatHlc,
  inSomeday,
  matchesFilter,
  PAYLOAD_SCHEMA,
  project,
  somedayTasks,
  taggedTasks,
  taggedWithin,
  tagKey,
  type FilterRules,
  type LocalRecord,
  type View,
} from '@ensydo/kernel';
import { arrange, defaultConfig, groupings, SORTINGS, type ViewConfig } from './arrange';
import type { Task } from './tasks';

/**
 * Vectors for the Rust core's views of tasks from every list (`crates/ensydo-core/src/screens/
 * views.rs`, `tests/screens_views.rs`): Anytime, Someday and saved filters, for each View option
 * and way of the Completed chip. Runs the web's real `anytimeTasks`, `somedayTasks`,
 * `filterTasks`, `doneTasks`, `matchesFilter` and `arrange` on a `project`ed view; what the
 * workspace model does between them (`smartTasks`, `viewDone`, `smartShown`, `smartGroups`)
 * lives in Svelte, so `laidOut` below follows it.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-views` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/views.fixture.json`;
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
const filter = (id: string, order: string, rules: FilterRules) =>
  record(id, ME, { type: 'filter', fields: { name: `Filter ${id}`, order, rules } });
const DONE = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;

const RECORDS = [
  list('l', 'a0'),
  list('m', 'a1'),
  task('a', 'l', 'a0', { priority: 2, tags: ['Work'], start: due(0), assignee: ME }),
  task('b', 'l', 'a1', { deadline: due(-2) }),
  task('c', 'l', 'a2', { priority: 3, tags: ['work', 'home'], start: due(3) }),
  task('d', 'l', 'a3', { someday: true }),
  task('e', 'l', 'a4', { someday: true, start: due(-1), priority: 1 }),
  task('f', 'l', 'a5', { someday: true, start: due(5), tags: ['home'] }),
  task('g', 'l', 'a6', { pinnedAt: '2026-12-10T00:00:00.000Z', priority: 1 }),
  task('h', 'l', 'a7', { parent: 'a', tags: ['Work'] }),
  task('i', 'm', 'a0', { priority: 2, deadline: due(1), assignee: ME }),
  task('j', 'm', 'a1', { someday: true, priority: 3 }),
  task('k', 'm', 'a2', { start: due(10), tags: ['Home'] }),
  task('n', 'm', 'a3', { tags: ['work'] }),
  task('p', 'l', 'a8', { completedAt: DONE(14), priority: 2 }),
  task('q', 'l', 'a9', { completedAt: DONE(13), someday: true }),
  task('r', 'm', 'a4', { completedAt: DONE(12), tags: ['Work'], cancelled: true }),
  task('s', 'm', 'a5', { completedAt: DONE(11), priority: 2, tags: ['work'] }),
  task('t', 'm', 'a6', { deadline: due(2), tags: ['Work/Meeting'] }),
  task('u', 'm', 'a7', { completedAt: DONE(10), tags: ['work/meeting/notes'] }),
  filter('f1', 'a0', { tags: ['work'], priorities: [2, 3] }),
  filter('f2', 'a1', { lists: ['m'], status: 'all' }),
  filter('f3', 'a2', { status: 'done' }),
  filter('f4', 'a3', { assignees: ['me'] }),
  filter('f5', 'a4', { status: 'wontdo' }),
  // Archived: its tasks are in none of the views
  record('z', 'z', {
    type: 'list',
    fields: { name: 'Z', order: 'a2', deletedAt: null, archivedAt: '2026-12-01T00:00:00.000Z' },
  }),
  task('z1', 'z', 'a0', { tags: ['work'], priority: 3 }),
  task('z2', 'z', 'a1', { someday: true }),
  task('z3', 'z', 'a2', { completedAt: DONE(14) }),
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

type Kind =
  | { kind: 'anytime' }
  | { kind: 'someday' }
  | { kind: 'filter'; id: string }
  | { kind: 'tag'; tag: string };
type DoneMode = 'off' | 'inline' | 'section';

/** `model.svelte.ts` `smartTasks`, `viewDone`, `smartShown` and `smartGroups` for a view */
function laidOut(view: View, kind: Kind, config: ViewConfig, mode: DoneMode) {
  const ctx = { today: TODAY, me: ME };
  if (kind.kind === 'tag') {
    // `model.svelte.ts` `tagged` and its `viewDone`
    const tagged = taggedTasks(view, kind.tag, TODAY);
    const done = doneTasks(view, (t) => taggedWithin(t, kind.tag), `tag\n${tagKey(kind.tag)}`);
    return laidFrom(view, tagged, done, config, mode);
  }
  const rules =
    kind.kind === 'filter' ? view.filters.find((f) => f.id === kind.id)!.rules : undefined;
  const tasks =
    kind.kind === 'anytime'
      ? anytimeTasks(view, TODAY)
      : kind.kind === 'someday'
        ? somedayTasks(view, TODAY)
        : filterTasks(view, rules!, ctx);
  const viewDone: Task[] | null =
    kind.kind === 'anytime'
      ? doneTasks(view, () => true, 'anytime')
      : kind.kind === 'someday'
        ? doneTasks(view, (t) => !!inSomeday(t, TODAY), `someday\n${TODAY}`)
        : (rules!.status ?? 'open') !== 'open'
          ? null
          : doneTasks(view, (t) => matchesFilter(t, { ...rules!, status: 'all' }, ctx));
  return laidFrom(view, tasks, viewDone, config, mode);
}

function laidFrom(
  view: View,
  tasks: Task[],
  viewDone: Task[] | null,
  config: ViewConfig,
  mode: DoneMode,
) {
  const shown = mode === 'inline' && viewDone?.length ? [...tasks, ...viewDone] : tasks;
  const groups = arrange(shown, config, { lists: view.lists, today: TODAY });
  return {
    groups: groups.map((g) => ({ key: g.key, ids: g.tasks.map((t) => t.id) })),
    done: (viewDone ?? []).map((t) => t.id),
    offersDone: viewDone !== null,
  };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('views.fixture.json', () => {
  it('holds how the web lays out Anytime, Someday, saved filters and tags', () => {
    const view = project(RECORDS.map(local), { me: () => ME });
    const kinds: Kind[] = [
      { kind: 'anytime' },
      { kind: 'someday' },
      ...['f1', 'f2', 'f3', 'f4', 'f5'].map((id) => ({ kind: 'filter' as const, id })),
      // A tag's view, nested ones included and in any spelling (tags.view, tags.nested)
      ...['work', 'Home', 'work/meeting', 'none'].map((tag) => ({ kind: 'tag' as const, tag })),
    ];
    const cases: { view: Kind; config: ViewConfig; mode: DoneMode; laid: unknown }[] = [];
    for (const kind of kinds) {
      const start = defaultConfig(kind.kind === 'filter' ? 'filter' : kind.kind);
      for (const mode of ['off', 'inline', 'section'] as const)
        cases.push({ view: kind, config: start, mode, laid: laidOut(view, kind, start, mode) });
      for (const group of groupings(kind.kind === 'filter' ? 'filter' : kind.kind))
        for (const sort of SORTINGS)
          for (const dir of ['asc', 'desc'] as const) {
            const config = { group, sort, dir } as ViewConfig;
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
