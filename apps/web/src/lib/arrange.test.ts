import { describe, expect, it } from 'vitest';
import { compareDue, formatHlc, whenOf } from '@ensydo/kernel';
import {
  arrange,
  arrangeNotes,
  arrangeToday,
  defaultBoardConfig,
  defaultConfig,
  groupings,
  listView,
  newestNote,
  OVERDUE,
  type Sorting,
  sortings,
  sortTasks,
  storeChoices,
  storedChoices,
  viewConfig,
  withEventDays,
} from './arrange';
import type { List, Task } from './tasks';

const task = (id: string, values: Partial<Task> = {}): Task => ({
  id,
  listId: 'a',
  kind: 'task',
  title: id,
  body: '',
  completedAt: null,
  cancelled: false,
  deletedAt: null,
  order: id,
  start: null,
  reminders: [],
  deadline: null,
  deadlineReminders: [],
  askEvery: null,
  someday: false,
  duration: null,
  evening: false,
  repeat: null,
  priority: 0,
  tags: [],
  section: null,
  parent: null,
  touched: '',
  checklistMode: false,
  checklist: [],
  pinnedAt: null,
  assignee: null,
  createdBy: null,
  assignedBy: null,
  completedBy: null,
  comments: [],
  readAt: null,
  attachments: [],
  formerIds: [],
  ...values,
});
const list = (id: string, name = id): List => ({
  id,
  name,
  inbox: false,
  forRoutine: false,
  order: id,
  deletedAt: null,
  color: null,
  icon: null,
  tint: null,
  description: '',
  open: [],
  done: [],
  trashed: [],
  sections: [],
  layout: 'list',
  archivedAt: null,
  parent: null,
  sharedParent: null,
  kind: 'list',
  view: null,
});
const lists = [list('a', 'Alpha'), list('b', 'Beta')];
const today = '2026-10-13';
const titles = (ts: Task[]) => ts.map((t) => t.title);

describe('sortTasks', () => {
  // Dates far ahead: sortTasks compares against the real today (a started task counts as today).
  const ts = [
    task('c', { priority: 1, start: { date: '2099-10-20', time: null } }),
    task('a', { priority: 3 }),
    task('b', { priority: 0, start: { date: '2099-10-14', time: null } }),
  ];
  it('sorts manually, by date (undated last both ways), priority and title', () => {
    expect(titles(sortTasks(ts, 'manual', 'asc', lists))).toEqual(['a', 'b', 'c']);
    expect(titles(sortTasks(ts, 'due', 'asc', lists))).toEqual(['b', 'c', 'a']);
    expect(titles(sortTasks(ts, 'due', 'desc', lists))).toEqual(['c', 'b', 'a']);
    expect(titles(sortTasks(ts, 'priority', 'asc', lists))).toEqual(['a', 'c', 'b']);
    expect(titles(sortTasks(ts, 'title', 'desc', lists))).toEqual(['c', 'b', 'a']);
  });
  it('sorts by the last change or comment, newest first', () => {
    const at = (ms: number) => formatHlc({ wall: ms, counter: 0, device: 'dev1' });
    const comment = (createdAt: string) => ({
      id: 'k',
      taskId: '',
      body: '',
      author: '',
      createdAt,
      editedAt: null,
      attachments: [],
    });
    const changed = [
      task('a', { touched: at(Date.parse('2026-10-01T00:00:00Z')) }),
      task('b', { touched: at(Date.parse('2026-10-10T00:00:00Z')) }),
      task('c', {
        touched: at(Date.parse('2026-10-05T00:00:00Z')),
        comments: [comment('2026-10-12T00:00:00Z')],
      }),
      task('d'),
    ];
    expect(titles(sortTasks(changed, 'changed', 'asc', lists))).toEqual(['c', 'b', 'a', 'd']);
    expect(titles(sortTasks(changed, 'changed', 'desc', lists))).toEqual(['d', 'a', 'b', 'c']);
    // The task open in place keeps its place from when it opened, though changed since.
    const held = { id: changed[2]!.id, at: Date.parse('2026-10-03T00:00:00Z') };
    expect(titles(sortTasks(changed, 'changed', 'asc', lists, held))).toEqual(['b', 'c', 'a', 'd']);
  });
  it('keeps a title being typed where it was, sorted by title', () => {
    const tasks = [task('apple'), task('cherry'), task('zebra')];
    const held = { id: tasks[2]!.id, at: 0, title: 'banana' };
    expect(titles(sortTasks(tasks, 'title', 'asc', lists, held))).toEqual([
      'apple',
      'zebra',
      'cherry',
    ]);
  });
  it('orders dates as the kernel does, each task looked at once (kqIAHkga)', () => {
    const days = ['2026-01-02', '2099-10-14', '2099-10-20'];
    const times = [null, '09:00', '17:30'];
    let reads = 0;
    const many = days.flatMap((a, i) =>
      [null, ...days].flatMap((b, j) =>
        times.map((time, k) => {
          const t = task(`${i}${j}${k}`, {
            priority: ((i + j + k) % 4) as Task['priority'],
            start: b ? { date: b, time } : null,
            deadline: (i + k) % 3 ? { date: a, time: times[j % 3]! } : null,
          });
          // What a task holds besides its dates isn't read: it can be long, and it's every task.
          return Object.defineProperty(t, 'comments', {
            enumerable: true,
            get: () => (reads++, []),
          });
        }),
      ),
    );
    const order = (dir: 1 | -1) =>
      [...many].sort((a, b) => {
        const [x, y] = [whenOf(a), whenOf(b)];
        if (!x !== !y) return x ? -1 : 1;
        return dir * (compareDue(x, y) || b.priority - a.priority) || (a.order < b.order ? -1 : 1);
      });
    const [asc, desc] = [titles(order(1)), titles(order(-1))];
    reads = 0;
    expect(titles(sortTasks(many, 'due', 'asc', lists))).toEqual(asc);
    expect(titles(sortTasks(many, 'due', 'desc', lists))).toEqual(desc);
    for (const group of ['due', 'priority', 'tag', 'list'] as const)
      arrange(many, { group, sort: 'due', dir: 'asc' }, { lists, today });
    expect(reads).toBe(0);
  });
  it('sorts manually by list first', () => {
    const mixed = [task('x', { listId: 'b', order: 'a' }), task('y', { order: 'z' })];
    expect(titles(sortTasks(mixed, 'manual', 'asc', lists))).toEqual(['y', 'x']);
  });
});

describe('arrange', () => {
  it('groups by date: missed deadlines, days of the week, later, no date', () => {
    const ts = [
      task('started', { start: { date: '2026-10-02', time: null } }),
      task('none'),
      task('later', { start: { date: '2026-11-30', time: null } }),
      task('tomorrow', { start: { date: '2026-10-14', time: null } }),
      task('late', { deadline: { date: '2026-10-01', time: null } }),
    ];
    const groups = arrange(ts, { group: 'due', sort: 'due', dir: 'asc' }, { lists, today });
    expect(groups.map((g) => g.key)).toEqual(['overdue', today, '2026-10-14', 'later', 'none']);
    expect(groups[0]!.warn).toBe(true);
  });
  it('groups by priority, first tag and list', () => {
    const ts = [task('p', { priority: 2, tags: ['work', 'home'] }), task('q', { listId: 'b' })];
    const cfg = { sort: 'manual', dir: 'asc' } as const;
    expect(arrange(ts, { ...cfg, group: 'priority' }, { lists, today }).map((g) => g.key)).toEqual([
      'p2',
      'p0',
    ]);
    expect(arrange(ts, { ...cfg, group: 'tag' }, { lists, today }).map((g) => g.label)).toEqual([
      'work',
      'No tag',
    ]);
    expect(arrange(ts, { ...cfg, group: 'list' }, { lists, today }).map((g) => g.label)).toEqual([
      'Alpha',
      'Beta',
    ]);
  });
});

describe('pinned tasks', () => {
  it('come first, in the order they were pinned, whatever the sorting', () => {
    const tasks = [
      task('a', { priority: 3 }),
      task('b', { pinnedAt: '2026-10-13T10:00:00Z' }),
      task('c', { pinnedAt: '2026-10-13T09:00:00Z' }),
    ];
    const groups = arrange(
      tasks,
      { group: 'none', sort: 'priority', dir: 'asc' },
      {
        lists: [],
        today: '2026-10-13',
      },
    );
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([
      ['pinned', ['c', 'b']],
      ['all', ['a']],
    ]);
  });
  it('stay in their groups on a board (its columns have no pinned part)', () => {
    const tasks = [
      task('a', { priority: 3 }),
      task('b', { priority: 3, pinnedAt: '2026-10-13T10:00:00Z' }),
    ];
    const groups = arrange(
      tasks,
      { group: 'priority', sort: 'manual', dir: 'asc' },
      { lists: [], today: '2026-10-13', unpinned: true },
    );
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([['p3', ['a', 'b']]]);
  });
});

describe('groupings', () => {
  it('a board groups by section, date, priority or tag, never by nothing', () => {
    expect(groupings('board')).toEqual(['section', 'due', 'priority', 'tag']);
  });
  it("a smart view's board groups by list, date, priority or tag, never by nothing", () => {
    expect(groupings('smart-board')).toEqual(['list', 'due', 'priority', 'tag']);
  });
});

describe('arrangeToday', () => {
  it('opens with what is overdue, longest overdue first, below pinned tasks', () => {
    const ts = [
      task('today', { start: { date: today, time: null } }),
      task('yesterday', { start: { date: '2026-10-12', time: null }, evening: true }),
      task('missed', { deadline: { date: '2026-10-10', time: null }, listId: 'b' }),
      task('pinned', { start: { date: '2026-10-01', time: null }, pinnedAt: '1' }),
      task('evening', { start: { date: today, time: null }, evening: true }),
    ];
    const groups = arrangeToday(ts, { group: 'list', sort: 'due', dir: 'asc' }, { lists, today });
    expect(groups.map((g) => [g.key, titles(g.tasks)])).toEqual([
      ['pinned', ['pinned']],
      ['overdue', ['missed', 'yesterday']],
      ['a', ['today']],
      ['evening', ['evening']],
    ]);
    expect(groups[1]!.warn).toBe(true);
  });

  it('puts Overdue last, after This Evening, when the view says bottom', () => {
    const ts = [
      task('today', { start: { date: today, time: null } }),
      task('missed', { deadline: { date: '2026-10-10', time: null } }),
      task('evening', { start: { date: today, time: null }, evening: true }),
    ];
    const groups = arrangeToday(
      ts,
      { group: 'list', sort: 'due', dir: 'asc', overdue: 'bottom' },
      { lists, today },
    );
    expect(groups.map((g) => g.key)).toEqual(['a', 'evening', 'overdue']);
  });

  it('sorts Overdue as the view says, ties longest overdue first (vPWNX9aK)', () => {
    const ts = [
      task('low old', { deadline: { date: '2026-10-01', time: null }, priority: 0 }),
      task('high new', { start: { date: '2026-10-12', time: null }, priority: 3 }),
      task('mid new', { deadline: { date: '2026-10-11', time: null }, priority: 2 }),
      task('mid old', { deadline: { date: '2026-10-05', time: null }, priority: 2 }),
    ];
    const overdue = (sort: Sorting, dir: 'asc' | 'desc' = 'asc') =>
      titles(
        arrangeToday(ts, { group: 'list', sort, dir }, { lists, today }).find(
          (g) => g.key === OVERDUE,
        )!.tasks,
      );
    expect(overdue('priority')).toEqual(['high new', 'mid old', 'mid new', 'low old']);
    expect(overdue('priority', 'desc')).toEqual(['low old', 'mid old', 'mid new', 'high new']);
    expect(overdue('title')).toEqual(['high new', 'low old', 'mid new', 'mid old']);
    // By date by how long it's overdue; in the dragged order longest overdue first.
    expect(overdue('due')).toEqual(['low old', 'mid old', 'mid new', 'high new']);
    expect(overdue('due', 'desc')).toEqual(['high new', 'mid new', 'mid old', 'low old']);
    expect(overdue('manual')).toEqual(['low old', 'mid old', 'mid new', 'high new']);
  });
});

describe('arrangeNotes (the Notes view)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 10, 24, 12);
  const at = (ms: number) => formatHlc({ wall: ms, counter: 0, device: 'd' });
  const note = (id: string, ago: number, values: Partial<Task> = {}) =>
    task(id, { kind: 'note', touched: at(now - ago * DAY), ...values });
  const keys = (groups: { key: string; tasks: Task[] }[]) =>
    groups.map((g) => [g.key, g.tasks.map((t) => t.id)]);
  const lists = [{ id: 'a', name: 'A' } as List, { id: 'b', name: 'B' } as List];
  const config = defaultConfig('notes');
  const ctx = { lists, today: '2026-11-24', now };

  it('Pinned, This week, Earlier, each the last changed first', () => {
    const notes = [
      note('old', 30),
      note('fresh', 0.1),
      note('pinned-old', 40, { pinnedAt: '2026-01-01T00:00:00Z' }),
      note('yesterday', 1),
      note('last-week', 8),
    ];
    expect(keys(arrangeNotes(notes, config, ctx))).toEqual([
      ['pinned', ['pinned-old']],
      ['week', ['fresh', 'yesterday']],
      ['earlier', ['last-week', 'old']],
    ]);
  });

  it('a newer comment counts as a change; empty groups are left out', () => {
    const commented = note('commented', 20, {
      comments: [
        { createdAt: new Date(now - DAY).toISOString() } as unknown as Task['comments'][number],
      ],
    });
    expect(keys(arrangeNotes([note('a', 2), commented], config, ctx))).toEqual([
      ['week', ['commented', 'a']],
    ]);
    expect(arrangeNotes([], config, ctx)).toEqual([]);
  });

  it('the note being edited keeps its place', () => {
    const notes = [note('a', 1), note('b', 2)];
    const edited = { ...notes[1]!, touched: at(now) };
    expect(
      keys(
        arrangeNotes([notes[0]!, edited], config, { ...ctx, held: { id: 'b', at: now - 2 * DAY } }),
      ),
    ).toEqual([['week', ['a', 'b']]]);
  });

  it('by when changed, sorted as chosen within This week and Earlier; Oldest first starts with Earlier (GiCPzQ4c)', () => {
    const notes = [note('b-new', 1), note('a-new', 2), note('z-old', 20), note('c-old', 9)];
    expect(keys(arrangeNotes(notes, { ...config, sort: 'title' }, ctx))).toEqual([
      ['week', ['a-new', 'b-new']],
      ['earlier', ['c-old', 'z-old']],
    ]);
    expect(keys(arrangeNotes(notes, { ...config, dir: 'desc' }, ctx))).toEqual([
      ['earlier', ['z-old', 'c-old']],
      ['week', ['a-new', 'b-new']],
    ]);
  });

  it('other groupings group as other views do, pinned first (GiCPzQ4c)', () => {
    const notes = [
      note('a1', 1),
      note('b1', 2, { listId: 'b', tags: ['x'] }),
      note('a2', 30, { tags: ['x'] }),
      note('pin', 3, { pinnedAt: '2026-01-01T00:00:00Z' }),
    ];
    expect(keys(arrangeNotes(notes, { ...config, group: 'list' }, ctx))).toEqual([
      ['pinned', ['pin']],
      ['a', ['a1', 'a2']],
      ['b', ['b1']],
    ]);
    expect(keys(arrangeNotes(notes, { ...config, group: 'tag' }, ctx))).toEqual([
      ['pinned', ['pin']],
      ['#x', ['b1', 'a2']],
      ['no-tag', ['a1']],
    ]);
    expect(keys(arrangeNotes(notes, { ...config, group: 'none', sort: 'title' }, ctx))).toEqual([
      ['pinned', ['pin']],
      ['all', ['a1', 'a2', 'b1']],
    ]);
  });

  it('offers notes’ groupings and sortings; a list’s record never gets the app’s own (GiCPzQ4c)', () => {
    expect(config.group).toBe('changed');
    expect(groupings('notes')).toEqual(['changed', 'list', 'tag', 'none']);
    expect(sortings('notes')).toEqual(['changed', 'title', 'priority']);
    expect(groupings('list')).not.toContain('changed');
    expect(groupings('today')).not.toContain('changed');
    expect(listView(config).group).toBe('none');
    expect(listView({ ...config, group: 'tag' }).group).toBe('tag');
  });
});

describe('newestNote (a notebook opens on it)', () => {
  const at = (wall: number) => formatHlc({ wall, counter: 0, device: 'd' });
  it('the note changed last; not a task, a subtask or a completed one', () => {
    const n = (id: string, wall: number, more: Partial<Task> = {}) =>
      task(id, { kind: 'note', touched: at(wall), ...more });
    expect(
      newestNote([
        n('old', 1000),
        n('new', 3000),
        n('task', 9000, { kind: 'task' }),
        n('sub', 9000, { parent: 'old' }),
        n('done', 9000, { completedAt: '2026-01-01T00:00:00Z' }),
      ])?.id,
    ).toBe('new');
    expect(newestNote([])).toBeNull();
  });
});

describe('the views’ defaults and what this device keeps of their options (JYUtw1eS)', () => {
  // @feature:views.today-default
  it('Today starts by date, the most important first; its board by list, by date', () => {
    expect(defaultConfig('today')).toEqual({ group: 'due', sort: 'priority', dir: 'asc' });
    expect(defaultBoardConfig('today')).toEqual({ group: 'list', sort: 'due', dir: 'asc' });
    expect(viewConfig('today', undefined)).toEqual(defaultConfig('today'));
    expect(viewConfig('today', undefined, true)).toEqual(defaultBoardConfig('today'));
    // Upcoming's stays by date; a board of another view starts as its list layout.
    expect(defaultConfig('upcoming')).toEqual({ group: 'due', sort: 'due', dir: 'asc' });
    expect(defaultBoardConfig('upcoming')).toEqual(defaultConfig('upcoming'));
  });

  it('by date, the day’s tasks go high priority first, Overdue still first', () => {
    const ts = [
      task('low', { priority: 1, start: { date: today, time: null } }),
      task('high', { listId: 'b', priority: 3, start: { date: today, time: null } }),
      task('late', { deadline: { date: '2026-10-01', time: null } }),
      task('mid', { priority: 2, start: { date: today, time: null } }),
    ];
    const groups = arrangeToday(ts, viewConfig('today', undefined), { lists, today });
    expect(groups.map((g) => [g.key, titles(g.tasks)])).toEqual([
      [OVERDUE, ['late']],
      [today, ['high', 'mid', 'low']],
    ]);
  });

  it('the old default kept unmarked counts as not chosen: the new default shows', () => {
    const old = { group: 'list', sort: 'due', dir: 'asc', lines: 2 } as const;
    expect(storedChoices('today', old)).toEqual({ lines: 2 });
    expect(viewConfig('today', old)).toEqual({ ...defaultConfig('today'), lines: 2 });
    // Turned the other way round, it was chosen: all of it stays (as the core's `over`).
    expect(viewConfig('today', { ...old, dir: 'desc' })).toMatchObject({
      group: 'list',
      sort: 'due',
      dir: 'desc',
    });
  });

  it('the old default chosen again after the change (marked) stays', () => {
    const chosen = { group: 'list', sort: 'due', v: 2 } as const;
    expect(viewConfig('today', chosen)).toEqual({ group: 'list', sort: 'due', dir: 'asc' });
  });

  it('any other stored choice stays, marked or not', () => {
    expect(viewConfig('today', { group: 'priority', sort: 'due', dir: 'asc' })).toEqual({
      group: 'priority',
      sort: 'due',
      dir: 'asc',
    });
    expect(viewConfig('today', { group: 'list', sort: 'title', dir: 'desc' })).toEqual({
      group: 'list',
      sort: 'title',
      dir: 'desc',
    });
    // Another view's (its default didn't change) stays whole.
    const upcoming = { group: 'list', sort: 'due', dir: 'asc' } as const;
    expect(viewConfig('upcoming', upcoming)).toEqual(upcoming);
    // On the board too: a choice wins over the board's default.
    expect(viewConfig('today', { sort: 'title', v: 2 }, true)).toEqual({
      group: 'list',
      sort: 'title',
      dir: 'asc',
    });
  });

  it('only what was changed is stored, marked', () => {
    expect(storeChoices('today', undefined, { sort: 'title' })).toEqual({ sort: 'title', v: 2 });
    expect(storeChoices('today', { sort: 'title', v: 2 }, { group: 'list' })).toEqual({
      sort: 'title',
      group: 'list',
      v: 2,
    });
    // From an unmarked old default: its other options stay, the default's parts don't.
    expect(
      storeChoices('today', { group: 'list', sort: 'due', dir: 'asc', lines: 1 }, { cards: true }),
    ).toEqual({ lines: 1, cards: true, v: 2 });
    // The old default picked again sticks.
    const again = storeChoices('today', undefined, { group: 'list', sort: 'due' });
    expect(viewConfig('today', again)).toEqual({ group: 'list', sort: 'due', dir: 'asc' });
  });
});

describe('withEventDays (Upcoming by date, 6zRmgfRH)', () => {
  const day = (n: number) => `2026-10-${13 + n}`;
  const events = (d: string) => ({ day: d });
  // @feature:calendars.events-under-day
  it('puts each day’s events with its group, and gives a day of events only its own, in order', () => {
    const ts = [
      task('pinned', { pinnedAt: '1', start: { date: day(1), time: null } }),
      task('late', { deadline: { date: '2026-10-01', time: null } }),
      task('tomorrow', { start: { date: day(1), time: null } }),
      task('in 4', { start: { date: day(4), time: null } }),
      task('later', { start: { date: '2026-12-01', time: null } }),
      task('none'),
    ];
    const groups = arrange(ts, defaultConfig('upcoming'), { lists, today });
    const days = [events(day(0)), events(day(1)), events(day(2)), events(day(6))];
    const shown = withEventDays(groups, days, today);
    expect(shown.map((g) => [g.key, g.label, titles(g.tasks), 'events' in g])).toEqual([
      ['pinned', 'Pinned', ['pinned'], false],
      [OVERDUE, 'Overdue', ['late'], false],
      [day(0), 'Today', [], true],
      [day(1), 'Tomorrow', ['tomorrow'], true],
      [day(2), expect.any(String), [], true],
      [day(4), expect.any(String), ['in 4'], false],
      [day(6), expect.any(String), [], true],
      ['later', 'Later', ['later'], false],
      ['none', 'No date', ['none'], false],
    ]);
    // No events: the groups as they were.
    expect(withEventDays(groups, [], today)).toBe(groups);
  });

  it('keeps a day of events a full group while a drag shows the empty days to drop on', () => {
    // As a drag starts: today is only a slot (no tasks), so it would show as a thin ghost.
    const dragging = [
      { key: day(0), label: 'Today', tasks: [], empty: true, ghost: true },
      { key: day(3), label: 'Friday', tasks: [], empty: true, ghost: true },
    ];
    const shown = withEventDays(dragging, [events(day(0))], today);
    expect(shown.map((g) => [g.key, 'ghost' in g && g.ghost, 'empty' in g && g.empty])).toEqual([
      [day(0), false, false],
      [day(3), true, true],
    ]);
  });
});
