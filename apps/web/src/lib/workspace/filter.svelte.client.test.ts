import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';

vi.mock('#lib/chrome-motion.svelte.js', () => ({ chromeChanging: () => {} }));
vi.mock('#lib/motion.svelte.js', () => ({ markGroupFold: () => {} }));
vi.mock('#lib/app.svelte.js', () => ({ app: { assigneeOf: () => null } }));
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

// The filter's effects run here (a client test): what was added under one filter is matched like
// the rest once the filter changes, and moving the Types focus from one kind to another is a change
// (EyelGWYA).
it('lets what was added go when the Types focus moves to another kind', () => {
  const tasks = [task('call'), task('idea', { kind: 'note' }), task('step', { parent: 'idea' })];
  const ws = $state({
    nav: { current: 'list-1', tag: null, list: { id: 'list-1' } },
    data: { view: { tasks: new Map(tasks.map((t) => [t.id, t])) } },
  });
  const filter = new TaskFilter(ws as unknown as Workspace);
  const present = ['task', 'note', 'habit'] as const;
  const stop = $effect.root(() => filter.init());
  // The effects' first run (a new view clears the filter) before the focus.
  flushSync();
  filter.focusKind('note', present);
  flushSync();
  expect(filter.isOnlyKind('note', present)).toBe(true);
  filter.added.add('call');
  expect(filter.hides('call')).toBe(false);
  filter.focusKind('task', present);
  flushSync();
  expect(filter.added.size).toBe(0);
  stop();
});
