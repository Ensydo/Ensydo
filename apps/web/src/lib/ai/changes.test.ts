import { describe, expect, it } from 'vitest';
import type { Task } from '../tasks';
import {
  MAX_CHANGES,
  UNDO_MS,
  preview,
  stale,
  undoable,
  undoPreview,
  type Applied,
  type Context,
  type Proposed,
} from './changes';

const task = (id: string, values: Partial<Task> = {}): Task => ({
  id,
  listId: 'home',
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

const people: Record<string, string[]> = { family: ['Ana'], work: ['Bo'], new: [], newer: [] };
const cx = (tasks: Task[]): Context => {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return {
    task: (id) => byId.get(id) ?? tasks.find((t) => t.formerIds.includes(id)),
    descendants: (id) => tasks.filter((t) => t.parent === id),
    listIds: new Set(['home', 'family', 'work', 'errands', 'new', 'newer']),
    sharedWith: (l) => people[l] ?? null,
  };
};
const day = (date: string, time: string | null = null) => ({ date, time });

describe('Ask’s bulk changes, before → after (a9p7Ewvq)', () => {
  it('leaves a move unticked when a list is shared and its people aren’t known yet (bVpLkmST)', () => {
    for (const [from, to] of [
      ['home', 'new'],
      ['new', 'home'],
      ['new', 'newer'],
      ['new', 'family'],
    ] as const) {
      const p = preview([{ id: 'a', list: to }], cx([task('a', { listId: from })]));
      expect(p.tasks[0]!.fields[0]).toMatchObject({ field: 'list', on: false, why: 'sharing' });
    }
  });

  it('shows each asked field before → after, ticked; leaves out what wouldn’t change', () => {
    const milk = task('milk', { start: day('2026-12-03', '09:00'), tags: ['shop'], priority: 1 });
    const p = preview(
      [
        {
          id: 'milk',
          title: 'Buy oat milk',
          // Only a date: the task keeps its time
          start: day('2026-12-05'),
          priority: 1,
          addTags: ['shop', 'urgent'],
          removeTags: ['SHOP'],
        },
        { id: 'ghost', title: 'Not there' },
        { id: 'milk', deadline: day('2026-12-06') },
      ],
      cx([milk]),
    );
    expect(p.more).toBe(0);
    expect(p.tasks).toHaveLength(1);
    expect(p.tasks[0]!.fields).toEqual([
      { field: 'title', before: 'milk', after: 'Buy oat milk', on: true },
      {
        field: 'start',
        before: day('2026-12-03', '09:00'),
        after: day('2026-12-05', '09:00'),
        on: true,
      },
      { field: 'deadline', before: null, after: day('2026-12-06'), on: true },
      { field: 'tags', before: ['shop'], after: ['urgent'], on: true },
    ]);
  });

  it('adds tags in any case once, and a deadline keeps its time', () => {
    const t = task('t', { tags: ['shop'], deadline: day('2026-12-05', '17:00') });
    const p = preview(
      [{ id: 't', addTags: ['Shop', 'Home', 'home'], deadline: day('2026-12-06') }],
      cx([t]),
    );
    expect(p.tasks[0]!.fields).toEqual([
      {
        field: 'deadline',
        before: day('2026-12-05', '17:00'),
        after: day('2026-12-06', '17:00'),
        on: true,
      },
      { field: 'tags', before: ['shop'], after: ['Home', 'shop'], on: true },
    ]);
  });

  it('shows at most 50 tasks and counts the rest', () => {
    const tasks = Array.from({ length: MAX_CHANGES + 7 }, (_, i) => task(`t${i}`));
    const p = preview(
      tasks.map((t): Proposed => ({ id: t.id, priority: 3 })),
      cx(tasks),
    );
    expect(p.tasks).toHaveLength(MAX_CHANGES);
    expect(p.more).toBe(7);
  });

  it('repeating tasks: a new start moves the series, done isn’t offered; notes have no done', () => {
    const gym = task('gym', {
      start: day('2026-12-03'),
      repeat: { freq: 'weekly', interval: 1 } as Task['repeat'],
    });
    const idea = task('idea', { kind: 'note' });
    const p = preview(
      [
        { id: 'gym', start: day('2026-12-04'), done: true },
        { id: 'idea', done: true },
      ],
      cx([gym, idea]),
    );
    expect(p.tasks.map((t) => [t.id, t.fields.map((f) => [f.field, f.why]), t.left])).toEqual([
      ['gym', [['start', 'series']], [{ field: 'done', why: 'repeats' }]],
      ['idea', [], [{ field: 'done', why: 'note' }]],
    ]);
  });

  it('subtasks move with their task; a move says its subtasks go along', () => {
    const move = task('move');
    const box = task('box', { parent: 'move' });
    const p = preview(
      [
        { id: 'move', list: 'errands' },
        { id: 'box', list: 'errands' },
      ],
      cx([move, box]),
    );
    expect(p.tasks[0]!.fields).toEqual([
      { field: 'list', before: 'home', after: 'errands', on: true, why: 'along', n: 1 },
    ]);
    expect(p.tasks[1]!.left).toEqual([{ field: 'list', why: 'subtask' }]);
  });

  it('shared lists: names their people; a move to other people starts unticked; unknown lists dropped', () => {
    const a = task('a', { listId: 'family' });
    const b = task('b');
    const p = preview(
      [
        { id: 'a', list: 'work', priority: 2 },
        { id: 'b', list: 'family' },
        { id: 'b', list: 'nowhere' },
      ],
      cx([a, b]),
    );
    expect(p.tasks[0]!.sharedWith).toEqual(['Ana']);
    expect(p.tasks[0]!.fields.find((f) => f.field === 'list')).toMatchObject({
      on: false,
      why: 'sharing',
    });
    expect(p.tasks[0]!.fields.find((f) => f.field === 'priority')!.on).toBe(true);
    // (b's last proposal named a list it can't go to: nothing for b)
    expect(p.tasks).toHaveLength(1);
  });

  it('a field that changed since it was shown is stale (unticked before applying)', () => {
    const milk = task('milk', { priority: 1 });
    const [c] = preview([{ id: 'milk', priority: 3 }], cx([milk])).tasks[0]!.fields;
    expect(stale(c!, milk)).toBe(false);
    expect(stale(c!, { ...milk, priority: 2 })).toBe(true);
    expect(stale(c!, undefined)).toBe(true);
  });
});

describe('Undo last Ask change (a9p7Ewvq)', () => {
  const applied: Applied = {
    at: 1_000,
    tasks: [
      {
        id: 'milk',
        title: 'milk',
        fields: [
          { field: 'priority', before: 0, after: 3 },
          { field: 'title', before: 'milk', after: 'Oat milk' },
          { field: 'done', before: false, after: true },
        ],
      },
      { id: 'gone', title: 'Gone', fields: [{ field: 'priority', before: 0, after: 2 }] },
      // Moved since on another device: found by its former ID
      { id: 'old', title: 'Box', fields: [{ field: 'tags', before: [], after: ['move'] }] },
    ],
  };

  it('is offered for 24 hours', () => {
    expect(undoable(applied, 1_000 + UNDO_MS - 1)).toBe(true);
    expect(undoable(applied, 1_000 + UNDO_MS)).toBe(false);
    expect(undoable(null)).toBe(false);
  });

  it('puts fields back; one changed since is unticked, one back already left out, a gone task said', () => {
    const milk = task('milk', { priority: 2, title: 'Oat milk', completedAt: null });
    const box = task('new', { formerIds: ['old'], tags: ['move'], title: 'Box' });
    const p = undoPreview(applied, cx([milk, box]));
    expect(p.tasks.map((t) => [t.id, t.fields, t.left])).toEqual([
      [
        'milk',
        [
          // Changed since (2, not 3): unticked
          { field: 'priority', before: 2, after: 0, on: false, why: 'changed' },
          { field: 'title', before: 'Oat milk', after: 'milk', on: true },
          // (Opened again since: already as it was)
        ],
        [],
      ],
      ['gone', [], [{ field: 'priority', why: 'gone' }]],
      ['new', [{ field: 'tags', before: ['move'], after: [], on: true }], []],
    ]);
  });

  it('a move back into a list shared since is unticked and said; one shared already is ticked', () => {
    const undone = (before: string, shared?: boolean, now = 'home') =>
      undoPreview(
        {
          at: 1_000,
          tasks: [
            {
              id: 'milk',
              title: 'milk',
              fields: [{ field: 'list', before, after: 'home' }],
              moved: { section: null, subs: [], ...(shared === undefined ? {} : { shared }) },
            },
          ],
        },
        cx([task('milk', { listId: now })]),
      ).tasks[0]!.fields.map((f) => [f.on, f.why]);
    expect(undone('family', false)).toEqual([[false, 'sharing']]);
    // Its people aren't known yet; moved on since; a record from before `shared` was kept
    expect(undone('new', false)).toEqual([[false, 'sharing']]);
    expect(undone('family', false, 'errands')).toEqual([[false, 'sharing']]);
    expect(undone('family')).toEqual([[false, 'sharing']]);
    expect(undone('family', true)).toEqual([[true, undefined]]);
    expect(undone('errands', false)).toEqual([[true, undefined]]);
  });
});
