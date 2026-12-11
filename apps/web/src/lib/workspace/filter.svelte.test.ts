import { describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';

vi.mock('#lib/chrome-motion.svelte.js', () => ({ chromeChanging: () => {} }));
vi.mock('#lib/motion.svelte.js', () => ({ markGroupFold: () => {} }));
vi.mock('#lib/app.svelte.js', () => ({
  app: { assigneeOf: (t: Task) => (t.assignee ? { id: t.assignee } : null) },
}));
import { TaskFilter } from './filter.svelte.js';
import type { Workspace } from './workspace.svelte.js';

const task = (id: string, extra: Partial<Task> = {}) =>
  ({
    id,
    title: id,
    body: '',
    tags: [],
    parent: null,
    assignee: null,
    kind: 'task',
    ...extra,
  }) as Task;

/** The parts of the workspace the filter reads: the view shown and its tasks */
function setUp(tasks: Task[], current = 'list-1') {
  const ws = $state({
    nav: { current, tag: null, list: { id: 'list-1' } as { id: string } | null },
    data: { view: { tasks: new Map(tasks.map((t) => [t.id, t])) } },
  });
  return { ws, filter: new TaskFilter(ws as unknown as Workspace) };
}

describe('TaskFilter', () => {
  const tasks = [
    task('home', { tags: ['home'] }),
    task('garden', { tags: ['home/garden', 'weekend'] }),
    task('work', { tags: ['Work'], assignee: 'ann' }),
    task('sub', { parent: 'parent', tags: ['weekend'], assignee: 'bob' }),
    task('parent'),
  ];

  it('hides nothing while it’s inactive', () => {
    const { filter } = setUp(tasks);
    expect(filter.active).toBe(false);
    expect(filter.hides('home')).toBe(false);
    expect(filter.shown.size).toBe(0);
  });

  it('keeps the tasks with every chosen tag, a parent tag matching its children', () => {
    const { filter } = setUp(tasks);
    filter.toggleTag('home');
    expect(filter.active).toBe(true);
    expect([...filter.shown].sort()).toEqual(['garden', 'home']);
    filter.toggleTag('weekend');
    expect([...filter.shown].sort()).toEqual(['garden']);
    expect(filter.hides('home')).toBe(true);
    expect(filter.hides('garden')).toBe(false);
  });

  it('chooses and unchooses a tag in any spelling', () => {
    const { filter } = setUp(tasks);
    filter.toggleTag('work');
    expect(filter.isTagChosen('WORK')).toBe(true);
    expect([...filter.shown]).toEqual(['work']);
    filter.toggleTag('Work');
    expect(filter.tags).toEqual([]);
    expect(filter.active).toBe(false);
  });

  it('leaves out the tasks with a tag left out, a parent tag taking its children', () => {
    const { filter } = setUp(tasks);
    filter.setTagPick('home', 'out');
    expect(filter.active).toBe(true);
    expect(filter.tagPick('HOME')).toBe('out');
    expect(filter.isTagChosen('home')).toBe(false);
    expect([...filter.shown].sort()).toEqual(['parent', 'sub', 'work']);
    // Taken in instead: a tag is only ever in one of the two.
    filter.setTagPick('home', 'in');
    expect(filter.excludedTags).toEqual([]);
    expect([...filter.shown].sort()).toEqual(['garden', 'home']);
    // In and out together: taken in and weekend left out.
    filter.setTagPick('weekend', 'out');
    expect([...filter.shown]).toEqual(['home']);
    filter.setTagPick('home', undefined);
    filter.setTagPick('weekend', undefined);
    expect(filter.active).toBe(false);
    filter.setTagPick('work', 'out');
    filter.clearTags();
    expect(filter.excludedTags).toEqual([]);
  });

  it('keeps a matching subtask’s parent in view', () => {
    const { filter } = setUp(tasks);
    filter.toggleTag('weekend');
    expect([...filter.shown].sort()).toEqual(['garden', 'parent', 'sub']);
  });

  it('takes the people chosen and leaves out the ones left out', () => {
    const { filter } = setUp(tasks);
    filter.assignees.set('ann', 'in');
    expect([...filter.shown]).toEqual(['work']);
    filter.assignees.set('none', 'in');
    expect([...filter.shown].sort()).toEqual(['garden', 'home', 'parent', 'work']);
    filter.assignees.clear();
    filter.assignees.set('bob', 'out');
    expect(filter.hides('sub')).toBe(true);
    expect(filter.hides('home')).toBe(false);
    filter.clearTags();
    expect(filter.active).toBe(false);
  });

  it('shows tasks added while filtering, with their parents', () => {
    const { filter } = setUp(tasks);
    filter.toggleTag('Work');
    filter.added.add('sub');
    expect([...filter.shown].sort()).toEqual(['parent', 'sub', 'work']);
  });

  it('gives a new task the chosen tags it hasn’t, and the one person taken in', () => {
    const { filter, ws } = setUp(tasks);
    expect(filter.forNew(['x'], 'list-1')).toEqual({ tags: ['x'] });
    filter.toggleTag('home');
    filter.toggleTag('Errand');
    expect(filter.forNew(['errand'], 'list-1')).toEqual({ tags: ['errand', 'home'] });
    filter.assignees.set('ann', 'in');
    expect(filter.forNew([], 'list-1')).toEqual({ tags: ['home', 'Errand'], assignee: 'ann' });
    // In another list than the one shown, they may not be a member.
    expect(filter.forNew([], 'list-2').assignee).toBeUndefined();
    ws.nav.list = null;
    expect(filter.forNew([], 'list-1').assignee).toBeUndefined();
    ws.nav.list = { id: 'list-1' };
    // Two people, or nobody: nobody to assign.
    filter.assignees.set('bob', 'in');
    expect(filter.forNew([], 'list-1').assignee).toBeUndefined();
    filter.assignees.clear();
    filter.assignees.set('none', 'in');
    expect(filter.forNew([], 'list-1').assignee).toBeUndefined();
  });

  it('is offered in views of tasks only', () => {
    expect(setUp([], 'list-1').filter.available).toBe(true);
    expect(setUp([], 'today').filter.available).toBe(true);
    for (const v of ['habits', 'calendar', 'trash', 'start'])
      expect(setUp([], v).filter.available).toBe(false);
  });

  it('opens with an empty query and closes', () => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('requestIdleCallback', (fn: () => void) => setTimeout(fn, 0));
    const { filter } = setUp(tasks);
    filter.open();
    expect(filter.query).toBe('');
    filter.query = 'abc';
    filter.open();
    expect(filter.query).toBe('abc');
    filter.close();
    expect(filter.query).toBeNull();
    vi.unstubAllGlobals();
  });

  describe('Types (EyelGWYA)', () => {
    const mixed = [
      task('call'),
      task('idea', { kind: 'note' }),
      task('step', { parent: 'idea' }),
      task('aside', { kind: 'note', parent: 'call' }),
    ];
    const present = ['task', 'note', 'habit'] as const;

    it('hides a kind with its eye, and shows it again', () => {
      const { filter } = setUp(mixed);
      filter.toggleKind('note');
      expect(filter.active).toBe(true);
      // A task inside a hidden note keeps it in view, as a match keeps its parent.
      expect([...filter.shown].sort()).toEqual(['call', 'idea', 'step']);
      expect(filter.hides('aside')).toBe(true);
      filter.toggleKind('note');
      expect(filter.active).toBe(false);
    });

    it('hiding only routines leaves the rows alone', () => {
      const { filter } = setUp(mixed);
      filter.toggleKind('habit');
      expect(filter.hiddenKinds.has('habit')).toBe(true);
      expect(filter.active).toBe(false);
      expect(filter.hides('call')).toBe(false);
    });

    it('focus shows only that kind of those present, and all again on a second press', () => {
      const { filter } = setUp(mixed);
      filter.focusKind('note', present);
      expect([...filter.hiddenKinds].sort()).toEqual(['habit', 'task']);
      expect(filter.isOnlyKind('note', present)).toBe(true);
      expect(filter.isOnlyKind('task', present)).toBe(false);
      expect(filter.hides('step')).toBe(true);
      expect(filter.hides('idea')).toBe(false);
      // (A task holding a note stays, as the note's parent.)
      expect(filter.hides('call')).toBe(false);
      filter.focusKind('note', present);
      expect(filter.hiddenKinds.size).toBe(0);
    });

    it('focus on another kind moves the focus there', () => {
      const { filter } = setUp(mixed);
      filter.focusKind('note', present);
      filter.focusKind('task', present);
      expect([...filter.hiddenKinds].sort()).toEqual(['habit', 'note']);
      // A kind this list doesn't hold isn't hidden.
      filter.focusKind('task', ['task', 'note']);
      expect([...filter.hiddenKinds]).toEqual([]);
      filter.focusKind('task', ['task', 'note']);
      expect([...filter.hiddenKinds]).toEqual(['note']);
    });

    it('Reset and another view let the types go', () => {
      const { filter } = setUp(mixed);
      filter.toggleKind('task');
      filter.clearTags();
      expect(filter.hiddenKinds.size).toBe(0);
      expect(filter.active).toBe(false);
    });
  });
});
