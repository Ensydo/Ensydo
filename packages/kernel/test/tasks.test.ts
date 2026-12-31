import { describe, expect, it } from 'vitest';
import {
  allGroups,
  allTags,
  anytimeTasks,
  assignedTasks,
  completedGroups,
  doneTasks,
  countMatches,
  daysLeft,
  listProgress,
  listRows,
  missedDeadline,
  noteTasks,
  overdueSince,
  orderAtEnd,
  overdueTask,
  pinnedTasks,
  prepareSearch,
  recentTasks,
  reorder,
  search,
  searchLists,
  searchTasks,
  searchTags,
  sectionGroups,
  subtasksAway,
  subtasksWith,
  isApart,
  somedayTasks,
  taggedTasks,
  taggedWithin,
  inSomeday,
  inToday,
  inUpcoming,
  tagKey,
  todayDone,
  todayTasks,
  unreadComments,
  upcomingTasks,
  whenOf,
  withTag,
} from '@ensydo/kernel';
import type { Comment, List, Task, View } from '../src/types/view';

const task = (id: string, extra: Partial<Parameters<typeof listRows>[1][number]> = {}) => ({
  id,
  order: id,
  pinnedAt: null,
  section: null,
  parent: null,
  completedAt: null,
  ...extra,
});

describe('listRows', () => {
  it('pinned first, then no section, then each section; subtasks under their parent', () => {
    const rows = listRows(
      [{ id: 's1' }, { id: 's2' }],
      [
        task('b', { section: 's2' }),
        task('a', { section: 's1' }),
        task('c'),
        task('p2', { pinnedAt: '2026-10-19T10:00:00Z', section: 's1' }),
        task('p1', { pinnedAt: '2026-10-19T09:00:00Z' }),
        task('a2', { parent: 'a', completedAt: '2026-10-19T09:00:00Z', order: 'a0' }),
        task('a1', { parent: 'a', order: 'a1', section: 's1' }),
        task('a11', { parent: 'a1', section: 's1' }),
        task('orphan', { parent: 'gone', section: 'gone' }),
      ],
    );
    expect(rows.map((r) => [r.task.id, r.section, r.depth, r.pinned])).toEqual([
      ['p1', null, 0, true],
      ['p2', null, 0, true],
      ['c', null, 0, false],
      // Its parent and its section aren't there: at the top, without a section.
      ['orphan', null, 0, false],
      ['a', 's1', 0, false],
      // Open subtasks before completed ones.
      ['a1', 's1', 1, false],
      ['a11', 's1', 2, false],
      ['a2', 's1', 1, false],
      ['b', 's2', 0, false],
    ]);
  });

  it('shows an open subtask in another section than its open parent there, naming it', () => {
    const rows = listRows(
      [{ id: 's1' }, { id: 's2' }],
      [
        task('p', { section: 's1' }),
        task('with', { parent: 'p', section: 's1', order: 'a0' }),
        task('away', { parent: 'p', section: 's2', order: 'a1' }),
        task('under', { parent: 'away', section: 's2' }),
        // Completed: under its parent, whatever its section.
        task('done', { parent: 'p', section: 's2', completedAt: '2026-10-19T09:00:00Z' }),
        task('loose', { parent: 'p', order: 'a2' }),
        task('b', { section: 's2', order: 'a0' }),
      ],
    );
    expect(rows.map((r) => [r.task.id, r.section, r.depth, r.apart ?? null])).toEqual([
      ['loose', null, 0, 'p'],
      ['p', 's1', 0, null],
      ['with', 's1', 1, null],
      ['done', 's1', 1, null],
      ['b', 's2', 0, null],
      ['away', 's2', 0, 'p'],
      ['under', 's2', 1, null],
    ]);
  });
});

const TODAY = '2026-10-29';
const day = (date: string, time: string | null = null) => ({ date, time });

function t(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    listId: 'l1',
    kind: 'task',
    title: id,
    body: '',
    completedAt: null,
    cancelled: false,
    deletedAt: null,
    order: id,
    start: null,
    reminders: [],
    repeat: null,
    deadline: null,
    deadlineReminders: [],
    someday: false,
    duration: null,
    evening: false,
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
    ...extra,
  };
}

function list(id: string, tasks: Task[], extra: Partial<List> = {}): List {
  return {
    id,
    name: id,
    inbox: false,
    forRoutine: false,
    order: id,
    deletedAt: null,
    color: null,
    icon: null,
    tint: null,
    description: '',
    open: tasks.filter((x) => !x.completedAt).map((x) => ({ ...x, listId: id })),
    done: tasks.filter((x) => x.completedAt).map((x) => ({ ...x, listId: id })),
    trashed: [],
    sections: [],
    layout: 'list',
    archivedAt: null,
    parent: null,
    sharedParent: null,
    kind: 'list',
    view: null,
    ...extra,
  };
}

const viewOf = (...lists: List[]) => ({ lists }) as unknown as View;
const ids = (tasks: { id: string }[]) => tasks.map((x) => x.id);

describe('dates of a task', () => {
  it('sorts and groups by the deadline or the start, whichever is first; started counts as today', () => {
    expect(whenOf(t('a'), TODAY)).toBeNull();
    expect(whenOf(t('a', { start: day('2026-10-01') }), TODAY)).toEqual(day(TODAY));
    expect(whenOf(t('a', { start: day('2026-11-05', '09:00') }), TODAY)).toEqual(
      day('2026-11-05', '09:00'),
    );
    expect(whenOf(t('a', { deadline: day('2026-11-02') }), TODAY)).toEqual(day('2026-11-02'));
    expect(
      whenOf(t('a', { start: day('2026-11-05'), deadline: day('2026-11-02') }), TODAY),
    ).toEqual(day('2026-11-02'));
    expect(
      whenOf(t('a', { start: day('2026-11-01'), deadline: day('2026-11-02') }), TODAY),
    ).toEqual(day('2026-11-01'));
  });

  it('tells a missed deadline and overdue tasks apart', () => {
    const late = t('a', { deadline: day('2026-10-28') });
    expect(missedDeadline(late, TODAY)).toBe(true);
    expect(missedDeadline({ ...late, completedAt: '2026-10-28T10:00:00Z' }, TODAY)).toBe(false);
    expect(missedDeadline(t('a', { deadline: day(TODAY) }), TODAY)).toBe(false);
    expect(overdueTask(t('a', { start: day('2026-10-20') }), TODAY)).toBe(true);
    expect(overdueTask(late, TODAY)).toBe(true);
    expect(overdueTask(t('a', { start: day(TODAY) }), TODAY)).toBe(false);
    expect(
      overdueTask(t('a', { start: day('2026-10-20'), completedAt: '2026-10-21T00:00:00Z' }), TODAY),
    ).toBe(false);
  });

  it('says since when a task has been overdue', () => {
    expect(overdueSince(t('a'))).toBeNull();
    expect(overdueSince(t('a', { start: day('2026-10-01') }))).toEqual(day('2026-10-01'));
    expect(overdueSince(t('a', { deadline: day('2026-10-03') }))).toEqual(day('2026-10-03'));
    expect(overdueSince(t('a', { start: day('2026-10-05'), deadline: day('2026-10-03') }))).toEqual(
      day('2026-10-03'),
    );
    expect(
      overdueSince(t('a', { start: day('2026-10-03'), deadline: day('2026-10-03', '10:00') })),
    ).toEqual(day('2026-10-03'));
  });

  it('counts the whole days left in the trash, never below 0', () => {
    const now = Date.parse('2026-10-29T12:00:00Z');
    expect(daysLeft('2026-10-29T12:00:00Z', 30, now)).toBe(30);
    expect(daysLeft('2026-10-20T13:00:00Z', 10, now)).toBe(2);
    expect(daysLeft('2026-09-01T00:00:00Z', 30, now)).toBe(0);
    // Deleted just after `now` was read: never more days than it stays.
    expect(daysLeft('2026-10-29T12:00:05Z', 30, now)).toBe(30);
  });
});

describe('a list', () => {
  it('groups its open top-level tasks by section, those without a known one first', () => {
    const l = list('l1', [
      t('a', { section: 's1' }),
      t('b'),
      t('c', { section: 'gone' }),
      t('d', { section: 's1', parent: 'a' }),
    ]);
    l.sections = [
      { id: 's1', name: 'One', order: 'a' },
      { id: 's2', name: 'Two', order: 'b' },
    ] as List['sections'];
    expect(sectionGroups(l).map((g) => [g.section?.id ?? null, ids(g.tasks)])).toEqual([
      [null, ['b', 'c']],
      ['s1', ['a']],
      ['s2', []],
    ]);
  });

  it('shows a subtask in another section than its parent there, and says where from under it', () => {
    const done = '2026-10-28T10:00:00Z';
    const l = list('l1', [
      t('a', { section: 's1' }),
      t('with', { section: 's1', parent: 'a' }),
      t('away', { section: 's2', parent: 'a' }),
      t('away2', { section: 's2', parent: 'a', order: 'b' }),
      t('loose', { parent: 'a' }),
      t('under', { section: 's2', parent: 'away' }),
      // Under a completed task: with it, in Completed.
      t('x', { section: 's1', completedAt: done }),
      t('ofDone', { section: 's2', parent: 'x' }),
    ]);
    l.sections = [
      { id: 's1', name: 'One', order: 'a' },
      { id: 's2', name: 'Two', order: 'b' },
    ] as List['sections'];
    expect(sectionGroups(l).map((g) => [g.section?.id ?? null, ids(g.tasks)])).toEqual([
      [null, ['loose']],
      ['s1', ['a']],
      ['s2', ['away', 'away2']],
    ]);
    const known = new Set(['s1', 's2']);
    const a = l.open.find((x) => x.id === 'a')!;
    const kids = l.open.filter((x) => x.parent === 'a');
    expect(ids([...subtasksWith(a, kids, known)])).toEqual(['with']);
    expect(subtasksAway(a, kids, l.sections).map((x) => [x.section?.id ?? null, x.count])).toEqual([
      [null, 1],
      ['s2', 2],
    ]);
    // A completed subtask is with it wherever its section, and nothing is away then.
    const doneAway = t('d', { section: 's2', parent: 'a', completedAt: done });
    expect(isApart(doneAway, a, known)).toBe(false);
    expect(subtasksAway(a, [doneAway], l.sections)).toEqual([]);
  });

  it('puts a new task after the last one of its section, done ones too, not subtasks', () => {
    const done = '2026-10-28T10:00:00Z';
    const l = list('l1', [
      t('a', { order: 'a0' }),
      t('b', { order: 'a5', completedAt: done }),
      t('c', { order: 'b0', parent: 'a' }),
      t('d', { order: 'a1', section: 's1' }),
      t('e', { order: 'a9', section: 'gone' }),
    ]);
    l.sections = [{ id: 's1', name: 'One', order: 'a' }] as List['sections'];
    // Without a section: after b (done) and e (its section is gone), not the subtask c.
    expect(orderAtEnd(l) > 'a9').toBe(true);
    expect(orderAtEnd(l) < 'b0').toBe(true);
    expect(orderAtEnd(l, 's1') > 'a1').toBe(true);
    expect(orderAtEnd(l, 's1') < 'a5').toBe(true);
    // Typed one after another, they keep their order.
    const first = orderAtEnd(l);
    l.open.push({ ...t('f', { order: first }), listId: 'l1' });
    expect(orderAtEnd(l) > first).toBe(true);
    expect(orderAtEnd(list('l2', []))).toBeTruthy();
  });

  it('measures progress over its top-level tasks, not notes or subtasks', () => {
    const done = '2026-10-28T10:00:00Z';
    expect(listProgress(list('l', []))).toBe(0);
    expect(
      listProgress(
        list('l', [
          t('a', { completedAt: done }),
          t('b'),
          t('c', { completedAt: done, parent: 'b' }),
          t('d', { kind: 'note' }),
          t('e', { completedAt: done }),
          t('f'),
        ]),
      ),
    ).toBe(0.5);
  });

  it('lists comments by others the user hasn’t read', () => {
    const c = (author: string, createdAt: string) => ({ author, createdAt }) as Comment;
    const task = t('a', {
      comments: [c('me', '2026-10-01'), c('ann', '2026-10-02'), c('ann', '2026-10-04')],
    });
    expect(unreadComments(task, 'me')).toHaveLength(2);
    expect(unreadComments({ ...task, readAt: '2026-10-03' }, 'me')).toHaveLength(1);
    expect(unreadComments(task, undefined)).toHaveLength(3);
  });
});

describe('tags', () => {
  it('compares tags in any case', () => {
    expect(tagKey('Work')).toBe('work');
    expect(withTag(['work'], 'WORK')).toEqual(['work']);
    expect(withTag(['work'], 'home')).toEqual(['work', 'home']);
  });

  it('counts the open tasks per tag, in the first spelling found, and keeps the array when nothing changed', () => {
    const done = '2026-10-28T10:00:00Z';
    const v = viewOf(
      list('l1', [t('a', { tags: ['Work', 'home'] }), t('b', { tags: ['work'] })]),
      list('l2', [t('c', { tags: ['Home'], completedAt: done }), t('d', { tags: ['zed'] })]),
    );
    const tags = allTags(v);
    expect(tags).toEqual([
      { tag: 'home', open: 1 },
      { tag: 'Work', open: 2 },
      { tag: 'zed', open: 1 },
    ]);
    expect(allTags(viewOf(...v.lists))).toBe(tags);
    expect(allTags(viewOf(v.lists[0]!))).not.toBe(tags);
  });

  it("counts only the tags of a list that changed, not every task's again (zQK6zDIE)", () => {
    let reads = 0;
    const counted = Object.defineProperty(t('a', { tags: [] }), 'tags', {
      get: () => (reads++, ['Work']),
      enumerable: true,
    });
    // (`list` copies its tasks, and the copy has no getter.)
    const same = { ...list('l1', []), open: [counted] };
    expect(allTags(viewOf(same, list('l2', [t('b')])))).toEqual([{ tag: 'Work', open: 1 }]);
    const once = reads;
    expect(once).toBeGreaterThan(0);
    // (The list itself is made anew by every edit; its arrays aren't.)
    expect(allTags(viewOf({ ...same }, list('l2', [t('b', { tags: ['work', 'zed'] })])))).toEqual([
      { tag: 'Work', open: 2 },
      { tag: 'zed', open: 1 },
    ]);
    expect(reads).toBe(once);
  });

  it('finds open tasks with a tag or one inside it, by due date', () => {
    const v = viewOf(
      list('l1', [
        t('a', { tags: ['work/meeting'], deadline: day('2026-11-03') }),
        t('b', { tags: ['Work'], start: day('2026-10-30') }),
        t('c', { tags: ['workshop'] }),
        t('d', { tags: ['work'], completedAt: '2026-10-01T00:00:00Z' }),
        t('e', { tags: ['work'] }),
      ]),
    );
    expect(ids(taggedTasks(v, 'WORK', TODAY))).toEqual(['b', 'a', 'e']);
  });
});

describe('the smart views', () => {
  it('reads only the start and deadline of a task, and whether it may only be looked at, to place it in Today or Upcoming (mTrFyq8z)', () => {
    const read = new Set<string>();
    const watched = (x: Task) =>
      new Proxy(x, {
        get(o, k, r) {
          if (typeof k === 'string') read.add(k);
          return Reflect.get(o, k, r) as unknown;
        },
      });
    expect(inToday(watched(t('a', { start: day(TODAY) })), TODAY)).toBe(true);
    expect(inUpcoming(watched(t('b', { deadline: day('2026-11-02') })), TODAY)).toBe(true);
    // ('date': the kernel's key list is for every depth, the start's and deadline's too)
    const places = ['start', 'deadline', 'date', 'lookOnly', 'toJSON'];
    expect([...read].filter((k) => !places.includes(k))).toEqual([]);
  });

  const v = viewOf(
    list('l1', [
      t('started', { start: day('2026-10-20') }),
      t('today-9', { start: day(TODAY, '09:00'), priority: 1 }),
      t('today', { start: day(TODAY) }),
      t('due-today', { deadline: day(TODAY), priority: 3 }),
      t('later', { start: day('2026-11-10') }),
      t('due-later', { deadline: day('2026-11-02') }),
      t('plain'),
      t('someday', { someday: true }),
      t('someday-started', { someday: true, start: day('2026-10-01') }),
      t('mine', { assignee: 'me', deadline: day('2026-11-01') }),
      t('mine-2', { assignee: 'me' }),
    ]),
    list('l2', [t('done', { start: day(TODAY), completedAt: '2026-10-29T08:00:00Z' })]),
  );

  it('Today: started or due, by date', () => {
    // Started ones count as today: then by start, a task without one last; times after.
    expect(ids(todayTasks(v, TODAY))).toEqual([
      'someday-started',
      'started',
      'today',
      'due-today',
      'today-9',
    ]);
    // The same tasks again: the same array.
    expect(todayTasks(v, TODAY)).toBe(todayTasks(viewOf(...v.lists), TODAY));
  });

  it('a task in a list to look at is in neither (TZUZD20X)', () => {
    const looked = [
      t('now', { start: day(TODAY), lookOnly: true }),
      t('late', { deadline: day('2026-10-01'), lookOnly: true }),
      t('soon', { deadline: day('2026-11-02'), lookOnly: true }),
    ];
    const seen = viewOf(list('l1', looked));
    expect(ids(todayTasks(seen, TODAY))).toEqual([]);
    expect(ids(upcomingTasks(seen, TODAY))).toEqual([]);
    expect(looked.filter((x) => inToday(x, TODAY) || inUpcoming(x, TODAY))).toEqual([]);
    expect(looked.filter((x) => overdueTask(x, TODAY))).toEqual([]);
  });

  it('Upcoming: starting or due later, by date', () => {
    expect(ids(upcomingTasks(v, TODAY))).toEqual(['mine', 'due-later', 'later']);
  });

  it('Anytime and Someday', () => {
    expect(ids(anytimeTasks(v, TODAY))).toEqual([
      'started',
      'today-9',
      'today',
      'due-today',
      'due-later',
      'plain',
      'mine',
      'mine-2',
    ]);
    expect(ids(somedayTasks(v, TODAY))).toEqual(['someday']);
  });

  it('Assigned to me, where the user is a member', () => {
    expect(ids(assignedTasks(v, 'me'))).toEqual(['mine', 'mine-2']);
    expect(assignedTasks(v, 'me', () => false)).toEqual([]);
  });

  it('groups open tasks by list, leaving out lists without any', () => {
    expect(allGroups(v).map((g) => g.list.id)).toEqual(['l1']);
  });
});

describe('what the views read of a task', () => {
  it('never its notes, comments or files, however long they are (kqIAHkga)', () => {
    const read = new Set<string>();
    const watched = (x: Task) =>
      new Proxy(x, {
        get(o, k, r) {
          if (typeof k === 'string') read.add(k);
          return Reflect.get(o, k, r) as unknown;
        },
      });
    const l = list('l', [
      t('evening', { start: day(TODAY, '18:00') }),
      t('morning', { start: day(TODAY, '08:00'), priority: 1 }),
      t('late', { deadline: day('2000-01-01') }),
      t('later', { start: day('2999-01-02') }),
      t('sooner', { deadline: day('2999-01-01') }),
      t('note', { kind: 'note', tags: ['a/b'], touched: '2' }),
      t('put-off', { someday: true, tags: ['a'] }),
    ]);
    const v = viewOf({ ...l, open: l.open.map(watched) });
    expect(ids(todayTasks(v, TODAY))).toEqual(['late', 'morning', 'evening']);
    expect(ids(upcomingTasks(v, TODAY))).toEqual(['sooner', 'later']);
    expect(ids(noteTasks(v))).toEqual(['note']);
    expect(ids(somedayTasks(v, TODAY))).toEqual(['put-off']);
    expect(ids(anytimeTasks(v, TODAY)).sort()).toEqual(
      ['evening', 'late', 'morning', 'note', 'sooner'].sort(),
    );
    expect(ids(taggedTasks(v, 'a', TODAY)).sort()).toEqual(['note', 'put-off']);
    expect(['body', 'comments', 'attachments', 'checklist'].filter((k) => read.has(k))).toEqual([]);
  });
});

describe('completed and recent tasks', () => {
  it('a view’s completed tasks: those it would show open; Today’s done today', () => {
    // (Local times: the day completed is the device's.)
    const v = viewOf(
      list('l1', [
        t('today-done', { deadline: day(TODAY), completedAt: `${TODAY}T09:00:00` }),
        t('overdue-done', { start: day('2026-10-20'), completedAt: `${TODAY}T18:00:00` }),
        t('done-yesterday', { deadline: day('2026-10-28'), completedAt: '2026-10-28T12:00:00' }),
        t('no-date-done', { completedAt: `${TODAY}T10:00:00` }),
        t('early', { deadline: day('2026-11-02'), completedAt: `${TODAY}T08:00:00` }),
        t('someday-done', { someday: true, completedAt: '2026-10-01T08:00:00' }),
        t('tagged-done', { tags: ['Work/a'], completedAt: '2026-10-02T08:00:00' }),
        t('open-today', { deadline: day(TODAY) }),
      ]),
    );
    expect(ids(todayDone(v, TODAY))).toEqual(['overdue-done', 'today-done']);
    expect(ids(doneTasks(v, (x) => inUpcoming(x, TODAY)))).toEqual(['early']);
    expect(ids(doneTasks(v, (x) => !!inSomeday(x, TODAY)))).toEqual(['someday-done']);
    expect(ids(doneTasks(v, (x) => taggedWithin(x, 'work')))).toEqual(['tagged-done']);
    expect(doneTasks(v)).toHaveLength(7);
  });

  it('groups completed tasks by day, newest first, won’t-do ones apart', () => {
    const v = viewOf(
      list('l1', [
        t('a', { completedAt: '2026-10-28T10:00:00' }),
        t('b', { completedAt: '2026-10-29T09:00:00' }),
        t('c', { completedAt: '2026-10-28T15:00:00' }),
        t('x', { completedAt: '2026-10-28T16:00:00', cancelled: true }),
      ]),
    );
    expect(completedGroups(v).map((g) => [g.day, ids(g.tasks)])).toEqual([
      ['2026-10-29', ['b']],
      ['2026-10-28', ['c', 'a']],
    ]);
    expect(completedGroups(v, true).map((g) => ids(g.tasks))).toEqual([['x']]);
  });

  it('lists the most recently changed tasks, open or done', () => {
    const v = viewOf(
      list('l1', [
        t('a', { touched: '3' }),
        t('b', { touched: '1' }),
        t('c', { touched: '2', completedAt: '2026-10-01T00:00:00Z' }),
      ]),
    );
    expect(ids(recentTasks(v))).toEqual(['a', 'c', 'b']);
    expect(ids(recentTasks(v, 1))).toEqual(['a']);
  });

  it('picks the recently changed tasks as sorting them all would, ties in list order', () => {
    // Few distinct times: many ties, across lists, open and done.
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lists = ['l1', 'l2', 'l3'].map((id) =>
      list(
        id,
        Array.from({ length: 40 }, (_, i) =>
          t(`${id}-${i}`, {
            touched: String(Math.floor(rand() * 9)),
            ...(rand() < 0.4 ? { completedAt: '2026-10-01T00:00:00Z' } : {}),
          }),
        ),
      ),
    );
    const v = viewOf(...lists);
    const sorted = v.lists
      .flatMap((l) => [...l.open, ...l.done])
      .sort((a, b) => (a.touched < b.touched ? 1 : a.touched > b.touched ? -1 : 0));
    for (const n of [0, 1, 3, 8, 20, 119, 120, 500, 3, 20, 8])
      expect(ids(recentTasks(v, n))).toEqual(ids(sorted.slice(0, n)));
  });

  it('walks only the lists whose tasks changed since the last time', () => {
    const many = (id: string, n: number) =>
      list(
        id,
        Array.from({ length: n }, (_, i) =>
          t(`${id}-${i}`, { touched: String(i % 50).padStart(2, '0') }),
        ),
      );
    const [l1, l2] = [many('l1', 300), many('l2', 300)];
    expect(ids(recentTasks(viewOf(l1, l2), 3))).toEqual(['l1-49', 'l1-99', 'l1-149']);
    // l1 unchanged (the same array): none of its tasks is looked at again.
    let read = 0;
    const counted = l1.open.map((x) => {
      const copy = { ...x };
      Object.defineProperty(copy, 'touched', { get: () => (read++, x.touched) });
      return copy;
    });
    const l1Counted = { ...l1, open: counted };
    recentTasks(viewOf(l1Counted, l2), 3);
    const first = read;
    expect(first).toBeGreaterThanOrEqual(300);
    recentTasks(viewOf(l1Counted, l2), 3);
    expect(read - first).toBeLessThan(30);
    // l2 edited (a new array): its newest task now comes first.
    const l2b = { ...l2, open: [...l2.open, t('new', { touched: '99' })] };
    expect(ids(recentTasks(viewOf(l1Counted, l2b), 3))).toEqual(['new', 'l1-49', 'l1-99']);
  });

  it('reads only when a task changed, of the tasks it orders (mTrFyq8z)', () => {
    const read = new Set<string>();
    const watched = (x: Task) =>
      new Proxy(x, {
        get(o, k, r) {
          if (typeof k === 'string') read.add(k);
          return Reflect.get(o, k, r) as unknown;
        },
      });
    const l = list('l', [
      t('a', { touched: '1' }),
      t('b', { touched: '3' }),
      t('c', { touched: '2' }),
    ]);
    const v = viewOf({ ...l, open: l.open.map(watched) });
    const top = recentTasks(v, 2);
    const keys = [...read];
    expect(ids(top)).toEqual(['b', 'c']);
    expect(keys.filter((k) => !['touched', 'toJSON'].includes(k))).toEqual([]);
  });

  it('reads no list again for the same lists (a list switch at many lists, mTrFyq8z)', () => {
    let reads = 0;
    const lists = Array.from({ length: 50 }, (_, i) =>
      list(`l${i}`, [t(`l${i}-a`, { touched: String(i).padStart(2, '0') })]),
    );
    const counted = new Proxy(lists, {
      get(a, k, r) {
        if (typeof k === 'string' && /^\d+$/.test(k)) reads++;
        return Reflect.get(a, k, r) as unknown;
      },
    });
    const v = { ...viewOf(), lists: counted };
    expect(ids(recentTasks(v, 2))).toEqual(['l49-a', 'l48-a']);
    const first = reads;
    expect(ids(recentTasks(v, 2))).toEqual(['l49-a', 'l48-a']);
    expect(reads).toBe(first);
    // Another limit: worked out again.
    expect(ids(recentTasks(v, 1))).toEqual(['l49-a']);
  });

  it("doesn't read an unchanged list's tasks again, not even which they are (mTrFyq8z)", () => {
    const many = (id: string) =>
      list(
        id,
        Array.from({ length: 300 }, (_, i) => t(`${id}-${i}`, { touched: String(i % 50) })),
      );
    const [l1, l2] = [many('l1'), many('l2')];
    let reads = 0;
    const open = new Proxy(l1.open, {
      get(a, k, r) {
        if (typeof k === 'string' && /^\d+$/.test(k)) reads++;
        return Reflect.get(a, k, r) as unknown;
      },
    });
    const v = viewOf({ ...l1, open }, l2);
    recentTasks(v, 3);
    const first = reads;
    expect(first).toBeGreaterThanOrEqual(300);
    recentTasks(v, 3);
    expect(reads - first).toBe(0);
  });
});

describe('search', () => {
  it('reads only what it searches of a task, as search warms up over every task (mTrFyq8z)', () => {
    const read = new Set<string>();
    const task = new Proxy(
      t('a', {
        title: 'Buy milk',
        body: 'at the café',
        tags: ['errands'],
        checklist: [{ text: 'Milk' }] as Task['checklist'],
      }),
      {
        get(o, k, r) {
          if (typeof k === 'string') read.add(k);
          return Reflect.get(o, k, r) as unknown;
        },
      },
    );
    prepareSearch(task);
    const searched = ['title', 'tags', 'body', 'checklist', 'text', 'attachments', 'name'];
    expect([...read].filter((k) => ![...searched, 'comments', 'toJSON'].includes(k))).toEqual([]);
  });

  const v = viewOf(
    list('l1', [
      t('a', { title: 'Buy milk', body: 'at the café' }),
      t('b', { title: 'Call Mum about milk' }),
      t('c', { title: 'Shopping', checklist: [{ text: 'Milk' }] as Task['checklist'] }),
      t('d', { title: 'Milk again', completedAt: '2026-10-01T00:00:00Z' }),
      t('e', { title: 'Plan', tags: ['errands'] }),
    ]),
  );

  it('finds every word in title, description, checklist and tags; open and title hits first', () => {
    expect(ids(search(v, 'milk'))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(search(v, 'cafe milk'))).toEqual(['a']);
    expect(ids(search(v, '#errands'))).toEqual(['e']);
    expect(search(v, '   ')).toEqual([]);
  });

  it('finds a task by its comments, after those with the words in the title', () => {
    const said = (body: string) => ({ body, attachments: [] }) as unknown as Comment;
    const w = viewOf(
      list('l1', [
        t('a', { title: 'Plan the trip', comments: [said('Ask **Zoë** about the tickets')] }),
        t('b', { title: 'Tickets', comments: [said('booked'), said('Zoe has them')] }),
        t('c', { title: 'Nothing here' }),
      ]),
    );
    expect(ids(search(w, 'zoe'))).toEqual(['a', 'b']);
    expect(ids(search(w, 'tickets'))).toEqual(['b', 'a']);
    expect(ids(search(w, 'booked zoe'))).toEqual(['b']);
  });

  it('sees a changed task as changed (the view gives it a new object)', () => {
    const before = t('a', { title: 'Old title' });
    expect(ids(search(viewOf(list('l1', [before])), 'old'))).toEqual(['a']);
    const after = {
      ...before,
      title: 'New title',
      comments: [{ body: 'later', attachments: [] } as unknown as Comment],
    };
    const w = viewOf(list('l1', [after]));
    expect(search(w, 'old')).toEqual([]);
    expect(ids(search(w, 'later'))).toEqual(['a']);
  });

  it('finds ß and umlauts written either way', () => {
    const w = viewOf(
      list('l1', [
        t('a', { title: 'Müll rausbringen' }),
        t('b', { title: 'Muell sortieren' }),
        t('c', { title: 'Hauptstraße 5' }),
        t('d', { title: 'During lunch' }),
      ]),
    );
    expect(ids(search(w, 'muell')).sort()).toEqual(['a', 'b']);
    expect(ids(search(w, 'Müll')).sort()).toEqual(['a', 'b']);
    expect(ids(search(w, 'mull'))).toEqual(['a']);
    expect(ids(search(w, 'strasse'))).toEqual(['c']);
    expect(search(w, 'due')).toEqual([]);
  });

  it('ranks word starts above hits inside a word, then title > tags > description > comments', () => {
    const said = (body: string) => ({ body }) as Comment;
    const w = viewOf(
      list('l1', [
        t('inword', { title: 'Report the bug' }),
        t('comment', { title: 'Router', comments: [said('port 22 is closed')] }),
        t('body', { title: 'Server', body: 'open the port' }),
        t('tag', { title: 'Firewall', tags: ['port'] }),
        t('title', { title: 'Port forwarding' }),
        t('done', { title: 'Port again', completedAt: '2026-10-01T00:00:00Z' }),
      ]),
    );
    expect(ids(search(w, 'port'))).toEqual(['title', 'tag', 'body', 'comment', 'inword', 'done']);
  });

  it('puts the recently changed first among equal matches', () => {
    const w = viewOf(
      list('l1', [
        t('old', { title: 'Milk', touched: '1' }),
        t('new', { title: 'Milk', touched: '3' }),
        t('mid', { title: 'Milk', touched: '2' }),
      ]),
    );
    expect(ids(search(w, 'milk'))).toEqual(['new', 'mid', 'old']);
  });

  it('puts the recently completed first among equal done matches', () => {
    // Completed long ago but changed since (a backdated check-off, cold.spec): by completion.
    const done = (at: string) => ({ completedAt: `2026-10-0${at}T00:00:00Z` });
    const w = viewOf(
      list('l1', [
        t('recent', { title: 'Milk', touched: '1', ...done('5') }),
        t('old', { title: 'Milk', touched: '9', ...done('1') }),
      ]),
    );
    expect(ids(search(w, 'milk'))).toEqual(['recent', 'old']);
  });

  it('finds file names', () => {
    const file = (name: string) => ({ name }) as Task['attachments'][number];
    const w = viewOf(
      list('l1', [t('a', { title: 'Taxes', attachments: [file('Lohnsteuer-2025.pdf')] })]),
    );
    expect(ids(search(w, 'lohnsteuer'))).toEqual(['a']);
    expect(ids(search(w, '2025 pdf'))).toEqual(['a']);
  });

  it('allows a typo in long words only when nothing matches without', () => {
    const w = viewOf(
      list('l1', [
        t('a', { title: 'Team meeting' }),
        t('b', { title: 'Meetings notes' }),
        t('c', { title: 'Dentist' }),
      ]),
    );
    const typo = searchTasks(w.lists[0]!.open, 'meetnig');
    expect(ids(typo.tasks)).toEqual(['a', 'b']);
    expect(typo.words.every((x) => x.typo)).toBe(true);
    // An exact match wins: no typo hits mixed in.
    const exact = searchTasks(w.lists[0]!.open, 'meeting');
    expect(ids(exact.tasks)).toEqual(['a', 'b']);
    expect(exact.words.some((x) => x.typo)).toBe(false);
    expect(ids(search(w, 'denitst'))).toEqual(['c']);
    // Short words: no typos.
    expect(search(w, 'tem')).toEqual([]);
    // Every word must still match: one exactly, one with its typo.
    expect(ids(search(w, 'team meetnig'))).toEqual(['a']);
  });

  it('searches 100k tasks within budget', () => {
    let seed = 42;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const syllables = ['ka', 'te', 'lo', 'mi', 'ru', 'sen', 'dor', 'an', 'el', 'ung', 'ber', 'st'];
    const vocab = Array.from({ length: 5000 }, () =>
      Array.from({ length: 2 + rand(3) }, () => syllables[rand(syllables.length)]).join(''),
    );
    vocab.push('Müll', 'Straße', 'Größe', 'Café', 'meeting', 'dentist', 'invoice');
    // Common words often, rare ones seldom; the real ones above are among the rare.
    const word = () => vocab[Math.floor((rand(1000) / 1000) ** 3 * vocab.length)]!;
    const words = (n: number) => Array.from({ length: n }, word).join(' ');
    const tasks = Array.from({ length: 100_000 }, (_, i) =>
      t(`t${i}`, {
        title: `${words(4)} ${i % 200 ? '' : vocab.at(-1 - (i % 7))}`,
        body: i % 3 ? words(20) : '',
        tags: i % 5 ? [] : ['work'],
        touched: String(i),
      }),
    );
    const w = viewOf(list('l1', tasks));
    search(w, 'warm the cache');
    // Core's types have no DOM or Node: the clock is there in both all the same.
    const { performance } = globalThis as unknown as { performance: { now(): number } };
    const time = (run: () => unknown) => {
      const at = performance.now();
      run();
      return performance.now() - at;
    };
    // Budget ~15 ms on a desktop for a word (~35 here), a typo ~25 (~75), a first letter or a
    // common word ~50 (~120; it matches most tasks). Runners under coverage are 5-10x slower and
    // their load comes and goes, so the limit is relative: the same search without the cache
    // (fresh task objects, ~1 s here), timed in the same rounds as the cached ones. Cached it's
    // 5-20 times faster; losing the cache makes it 1. (A plain scan of the texts was the
    // yardstick until gd0qxnYY: memory-bound, it swung 2x apart from the search under load.)
    // Broad words only log.
    const queries = ['e', vocab[0]!, 'dentist', 'muell strasse', 'Größe', 'meetnig'];
    // Seven rounds: on CI a burst that slowed all three of a query's searches (and none of the
    // three without the cache) put 'muell strasse' at 0.503, where 20 runs before it ranged
    // 0.12-0.32 (wACw0oRv).
    const rounds = Array.from({ length: 7 }, () => {
      const fresh = viewOf(
        list(
          'l1',
          tasks.map((x) => ({ ...x })),
        ),
      );
      const cold = time(() => search(fresh, 'dentist'));
      const warm = queries.map((q) => time(() => search(w, q)));
      return { cold, warm };
    });
    // The fastest of each, not the median of each round's share: load only ever adds time, and
    // a burst during one warm search turned a landing check red at 0.57 (jdXMDG9F).
    const fastest = (xs: number[]) => Math.min(...xs);
    const coldMs = fastest(rounds.map((r) => r.cold));
    const results = Object.fromEntries(
      queries.map((q, i) => {
        const ms = fastest(rounds.map((r) => r.warm[i]!));
        const share = ms / coldMs;
        return [q, { ms: Math.round(ms * 10) / 10, share: Math.round(share * 100) / 100 }];
      }),
    );
    const cold = Math.round(coldMs);
    console.log('search at 100k tasks, ms and share of', cold, 'ms without the cache:', results);
    for (const q of ['dentist', 'muell strasse', 'Größe', 'meetnig'])
      expect(results[q]!.share, q).toBeLessThan(0.5);
    expect(search(w, 'dentist').length).toBeGreaterThan(0);
  }, 120_000);

  it('finds a single letter only at word starts, and ranks the title first', () => {
    const said = (body: string) => ({ body, attachments: [] }) as unknown as Comment;
    const w = viewOf(
      list('l1', [
        t('inword', { title: 'Report the bug' }),
        t('comment', { title: 'Router', comments: [said('a port is closed')] }),
        t('title', { title: 'Port forwarding' }),
      ]),
    );
    expect(ids(search(w, 'p'))).toEqual(['title', 'comment']);
    expect(ids(search(w, 'po'))).toEqual(['title', 'comment', 'inword']);
  });

  it('counts where else the words are, outside the title', () => {
    const said = (body: string) => ({ body, attachments: [] }) as unknown as Comment;
    const task = t('a', {
      title: 'Milk',
      body: 'milk and more milk',
      tags: ['milk'],
      comments: [said('Müll'), said('no milk left')],
    });
    const words = (q: string) => searchTasks([task], q).words;
    expect(countMatches(task, words('milk'))).toBe(4);
    expect(countMatches(task, words('muell'))).toBe(1);
    expect(countMatches(task, words('milk'), 2)).toBe(2);
    expect(countMatches(task, words('zebra'))).toBe(0);
  });

  it('takes a fraction of the time for the first letter once the tasks are prepared', () => {
    // A big account's shape (X5I8Y5Dw): long descriptions and comment threads, read files'
    // text, some of it not ASCII. The first letter typed used to fold all of it.
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const vocab = ['meeting', 'Straße', 'Müll', 'release', 'deploy', 'café', 'Größe', 'test'];
    const words = (n: number) =>
      Array.from({ length: n }, () => vocab[rand(vocab.length)]).join(rand(9) ? ' ' : ' — ');
    const make = () =>
      Array.from({ length: 2000 }, (_, i) =>
        t(`t${i}`, {
          title: words(5),
          body: words(80),
          comments: Array.from({ length: i % 4 }, () => ({
            body: words(120),
            attachments: [],
          })) as unknown as Comment[],
          attachments: i % 10 ? [] : ([{ name: 'scan.pdf', text: words(600) }] as never),
          touched: String(i),
        }),
      );
    const { performance } = globalThis as unknown as { performance: { now(): number } };
    const time = (run: () => unknown) => {
      const at = performance.now();
      run();
      return performance.now() - at;
    };
    // Cold and prepared timed in the same rounds (runners under coverage are 5-10x slower, and
    // their load comes and goes): the first letter on fresh task objects, and on prepared ones.
    const rounds = Array.from({ length: 3 }, () => {
      const cold = make();
      const warm = make();
      for (const x of warm) prepareSearch(x);
      return {
        cold: time(() => searchTasks(cold, 'm')),
        warm: time(() => searchTasks(warm, 'm')),
      };
    });
    // The fastest of each: load only ever adds time (jdXMDG9F).
    const share = Math.min(...rounds.map((r) => r.warm)) / Math.min(...rounds.map((r) => r.cold));
    console.log('first letter, prepared vs cold:', rounds, 'share', share.toFixed(2));
    expect(share).toBeLessThan(0.5);
  }, 120_000);

  it('finds lists and tags by name', () => {
    const lists = [{ name: 'Café Plans' }, { name: 'Work' }];
    expect(searchLists(lists, 'cafe')).toEqual([lists[0]]);
    expect(searchLists(lists, '')).toEqual([]);
    const tags = [{ tag: 'work/meeting' }, { tag: 'home' }];
    expect(searchTags(tags, '#Work')).toEqual([tags[0]]);
    expect(searchTags(tags, '#')).toEqual(tags);
  });
});

describe('reorder', () => {
  const tasks = [
    { id: 'a', order: 'a0' },
    { id: 'b', order: 'a1' },
    { id: 'c', order: 'a2' },
  ];

  it('gives the moved task one key between its new neighbours', () => {
    expect(reorder(tasks, 'a', 0)).toEqual([]);
    const [moved] = reorder(tasks, 'a', 2);
    expect(moved!.id).toBe('a');
    expect(moved!.order > 'a2').toBe(true);
    const [first] = reorder(tasks, 'c', 0);
    expect(first!.order < 'a0').toBe(true);
    const [middle] = reorder(tasks, 'x', 1);
    expect(middle!.order > 'a0' && middle!.order < 'a1').toBe(true);
  });

  it('gives every task a fresh key when the neighbours tie', () => {
    const tied = [
      { id: 'a', order: 'a0' },
      { id: 'b', order: 'a0' },
      { id: 'c', order: 'a1' },
    ];
    const out = reorder(tied, 'c', 1);
    expect(out.map((x) => x.id)).toEqual(['a', 'c', 'b']);
    const keys = out.map((x) => x.order);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(3);
  });
});

describe('pinnedTasks', () => {
  it('keeps the pinned tasks in the order they were pinned', () => {
    expect(
      ids(
        pinnedTasks([
          { id: 'b', pinnedAt: '2026-10-02' },
          { id: 'x', pinnedAt: null },
          { id: 'a', pinnedAt: '2026-10-02' },
          { id: 'c', pinnedAt: '2026-10-01' },
        ]),
      ),
    ).toEqual(['c', 'a', 'b']);
  });
});

describe('noteTasks', () => {
  it('collects the open notes of every list, the most recently changed first', () => {
    const v = viewOf(
      list('a', [
        t('task', { touched: '9' }),
        t('old', { kind: 'note', touched: '1' }),
        t('done-note', { kind: 'note', touched: '8', completedAt: '2026-10-01T00:00:00Z' }),
      ]),
      list('b', [
        t('new', { kind: 'note', touched: '5' }),
        t('same', { kind: 'note', touched: '1' }),
      ]),
    );
    expect(ids(noteTasks(v))).toEqual(['new', 'old', 'same']);
    expect(noteTasks(viewOf(list('a', [t('x')])))).toEqual([]);
  });
});
