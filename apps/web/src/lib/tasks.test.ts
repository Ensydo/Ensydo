import { describe, expect, it } from 'vitest';
import type { LocalRecord } from '@ensydo/kernel';
import {
  inboxIdOf,
  listProgress,
  project,
  reorder,
  search,
  searchLists,
  searchTags,
  sectionGroups,
  anytimeTasks,
  somedayTasks,
  todayTasks,
  upcomingTasks,
  whenOf,
} from './tasks';

const t = '00000000100aa';
const f = <T>(v: T) => v;

function list(id: string, deletedAt: string | null = null): LocalRecord {
  return {
    id,
    spaceId: id,
    keyId: `${id}:1`,
    payload: {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f(id), inbox: f(id === 'inbox'), order: f('a0'), deletedAt: f(deletedAt) },
    },
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

function task(
  id: string,
  listId: string,
  extra: {
    due?: string;
    time?: string;
    done?: boolean;
    body?: string;
    deadline?: string;
    someday?: boolean;
  } = {},
): LocalRecord {
  return {
    ...list(listId),
    id,
    payload: {
      type: 'item',
      schema: 4,
      t,
      fields: {
        kind: f('task'),
        title: f(id),
        body: f(extra.body ?? ''),
        completedAt: f(extra.done ? '2026-10-12T08:00:00Z' : null),
        order: f('a0'),
        deletedAt: f(null),
        start: f(extra.due ? { date: extra.due, time: extra.time ?? null } : null),
        reminders: f([]),
        deadline: f(extra.deadline ? { date: extra.deadline, time: null } : null),
        someday: f(extra.someday ?? false),
      },
    },
  };
}

describe('views', () => {
  const today = '2026-10-12';
  const view = project([
    list('inbox'),
    list('work'),
    list('gone', '2026-10-10T00:00:00Z'),
    task('overdue', 'work', { due: '2026-10-10' }),
    task('today-late', 'inbox', { due: today, time: '18:00' }),
    task('today', 'inbox', { due: today }),
    task('done-today', 'inbox', { due: today, done: true }),
    task('friday', 'work', { due: '2026-10-16' }),
    task('tomorrow', 'work', { due: '2026-10-13' }),
    task('next-month', 'work', { due: '2026-11-12' }),
    task('no-date', 'inbox', { body: 'Café au lait' }),
    task('in-trashed-list', 'gone', { due: today }),
    task('missed', 'work', { deadline: '2026-10-11' }),
    task('deadline-soon', 'work', { deadline: '2026-10-14' }),
    task('later', 'inbox', { someday: true }),
  ]);

  it('Today: started tasks and deadlines due or missed', () => {
    expect(todayTasks(view, today).map((x) => x.id)).toEqual([
      'missed',
      'overdue',
      'today',
      'today-late',
    ]);
  });

  it('Upcoming: tasks starting or due later, by date', () => {
    expect(upcomingTasks(view, today).map((x) => x.id)).toEqual([
      'tomorrow',
      'deadline-soon',
      'friday',
      'next-month',
    ]);
  });

  it('Anytime: started or undated tasks, not Someday', () => {
    const ids = anytimeTasks(view, today).map((x) => x.id);
    expect(ids).toContain('no-date');
    expect(ids).toContain('overdue');
    expect(ids).not.toContain('tomorrow');
    expect(ids).not.toContain('later');
  });

  it('Someday: tasks put off', () => {
    expect(somedayTasks(view, today).map((x) => x.id)).toEqual(['later']);
  });

  it('whenOf: a past start is today, the earlier of start and deadline wins', () => {
    const byId = (id: string) => view.lists.flatMap((l) => l.open).find((x) => x.id === id)!;
    expect(whenOf(byId('overdue'), today)).toEqual({ date: today, time: null });
    expect(whenOf(byId('deadline-soon'), today)).toEqual({ date: '2026-10-14', time: null });
  });

  it('Search: every word, ignoring case and accents, open tasks first', () => {
    expect(search(view, 'CAFE lait').map((x) => x.id)).toEqual(['no-date']);
    expect(search(view, 'today').map((x) => x.id)).toEqual(['today', 'today-late', 'done-today']);
    expect(search(view, '  ')).toEqual([]);
  });

  it('Search lists and tags: every word of the name, with or without the #', () => {
    const lists = [{ name: 'Café Plans' }, { name: 'Work' }];
    expect(searchLists(lists, 'CAFE plan')).toEqual([lists[0]]);
    expect(searchLists(lists, '')).toEqual([]);
    const tags = [{ tag: 'work' }, { tag: 'home' }];
    expect(searchTags(tags, '#wor')).toEqual([tags[0]]);
    expect(searchTags(tags, '')).toEqual(tags);
    expect(searchTags(tags, '#')).toEqual(tags);
    expect(searchTags(tags, 'nothing')).toEqual([]);
  });
});

describe('reorder', () => {
  const tasks = [
    { id: 'a', order: 'a0' },
    { id: 'b', order: 'a1' },
    { id: 'c', order: 'a2' },
  ];
  const sorted = (ts: { id: string; order: string }[]) =>
    [...ts].sort((x, y) => (x.order < y.order ? -1 : x.order > y.order ? 1 : 0)).map((t) => t.id);
  const apply = (ts: typeof tasks, updates: { id: string; order: string }[]) =>
    ts.map((t) => updates.find((u) => u.id === t.id) ?? t);

  it('gives the moved task one key between its new neighbours', () => {
    const down = reorder(tasks, 'a', 2);
    expect(down).toHaveLength(1);
    expect(sorted(apply(tasks, down))).toEqual(['b', 'c', 'a']);
    expect(sorted(apply(tasks, reorder(tasks, 'c', 0)))).toEqual(['c', 'a', 'b']);
    expect(sorted(apply(tasks, reorder(tasks, 'a', 1)))).toEqual(['b', 'a', 'c']);
    expect(reorder(tasks, 'b', 1)).toEqual([]);
  });

  it('renumbers everything when the neighbours tie', () => {
    const tied = [
      { id: 'a', order: 'a0' },
      { id: 'b', order: 'a0' },
      { id: 'c', order: 'a1' },
    ];
    const updates = reorder(tied, 'c', 1);
    expect(updates).toHaveLength(3);
    expect(sorted(apply(tied, updates))).toEqual(['a', 'c', 'b']);
  });
});

describe('sections', () => {
  const rec = (id: string, spaceId: string, payload: unknown) =>
    ({ id, spaceId, payload }) as unknown as LocalRecord;
  const f = <T>(v: T) => v;
  const task = (id: string, order: string, section: string | null) =>
    rec(id, 'L', {
      type: 'item',
      schema: 4,
      t,
      fields: {
        kind: f('task'),
        title: f(id),
        body: f(''),
        completedAt: f(null),
        order: f(order),
        deletedAt: f(null),
        section: f(section),
      },
    });
  const section = (id: string, order: string, deletedAt: string | null = null) =>
    rec(id, 'L', {
      type: 'section',
      schema: 4,
      t,
      fields: { name: f(id), order: f(order), deletedAt: f(deletedAt) },
    });
  const list = rec('L', 'L', {
    type: 'list',
    schema: 4,
    t,
    fields: { name: f('L'), inbox: f(false), order: f('a0'), deletedAt: f(null) },
  });

  it('groups tasks by section; gone sections count as none', () => {
    const view = project([
      list,
      section('S2', 'a2'),
      section('S1', 'a1'),
      section('Gone', 'a3', '2026-10-12T00:00:00Z'),
      task('t1', 'a0', 'S1'),
      task('t2', 'a1', null),
      task('t3', 'a2', 'Gone'),
      task('t4', 'a3', 'S2'),
    ]);
    const groups = sectionGroups(view.lists[0]!).map((g) => [
      g.section?.id ?? null,
      g.tasks.map((t) => t.id),
    ]);
    expect(groups).toEqual([
      [null, ['t2', 't3']],
      ['S1', ['t1']],
      ['S2', ['t4']],
    ]);
  });

  it('places a task coming from another section', () => {
    const tasks = [
      { id: 'a', order: 'a0' },
      { id: 'b', order: 'a2' },
    ];
    const [u] = reorder(tasks, 'x', 1);
    expect(u!.id).toBe('x');
    expect(u!.order > 'a0' && u!.order < 'a2').toBe(true);
  });
});

describe('listProgress', () => {
  const tk = (kind = 'task', parent: string | null = null) => ({ kind, parent }) as never;
  it('counts top-level tasks only, done over all', () => {
    expect(listProgress({ open: [], done: [] })).toBe(0);
    expect(listProgress({ open: [tk(), tk('note'), tk('task', 'p')], done: [tk()] })).toBe(0.5);
    expect(listProgress({ open: [], done: [tk(), tk('task', 'p')] })).toBe(1);
  });
});

describe("project keeps what didn't change", () => {
  // The same objects across builds are ViewBuilder's (the kernel patches its view with what a
  // change touched); `project` builds a view at once, from the records it's given.
  it('the same tasks for the same records, the change for a changed record', () => {
    const records = [list('inbox'), task('a', 'inbox'), task('b', 'inbox')];
    const one = project(records);
    const changed = task('b', 'inbox', { due: '2026-10-20' });
    const two = project([records[0]!, records[1]!, changed]);
    expect(two.tasks.get('a')).toStrictEqual(one.tasks.get('a'));
    expect(two.tasks.get('b')).not.toStrictEqual(one.tasks.get('b'));
    expect(two.tasks.get('b')?.start?.date).toBe('2026-10-20');
  });

  it('the Inbox found from records alone is the one project shows', () => {
    const second = { ...list('inbox2'), payload: { ...list('inbox').payload! } } as LocalRecord;
    const trashed = list('inbox', '2026-10-01T00:00:00Z');
    expect(inboxIdOf([trashed, second], null)).toBe('inbox2');
    expect(inboxIdOf([trashed, second], null)).toBe(project([trashed, second]).inbox?.id);
    expect(inboxIdOf([list('work')], null)).toBeNull();
  });
});
