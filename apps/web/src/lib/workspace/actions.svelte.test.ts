import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({ app: { tagColors: {}, setTagColors: () => {} } }));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
/** How long a write takes (a busy device's) */
const write = vi.hoisted(() => ({
  ms: 0,
  slow: () => new Promise((r) => setTimeout(r, write.ms)),
}));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  trashTree: () => write.slow(),
  updateItem: () => write.slow(),
  updateItems: () => write.slow(),
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
// (Undo shows the task again: the bits of the page that reads.)
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import { restore, TaskActions } from './actions.svelte.js';
import {
  editStarted,
  isLeaving,
  markMoving,
  movedHere,
  viewShown,
} from '#lib/motion/rows.svelte.js';
import type { Workspace } from './workspace.svelte.js';
import type { Task } from '@ensydo/kernel';

/**
 * A busy device: the write and the read after it take 2 s each, then the read is shown. `seen`:
 * whether the rows were still marked when it was shown (their fold and slide go by the marks;
 * a release run and a landing check on a loaded runner, yWoCS3eQ).
 */
function slowEdit(id: string) {
  write.ms = 2000;
  const seen: { leaving?: boolean; moving?: boolean } = {};
  // (As workspace/data's: marks made while it's under way last from when its read is shown.)
  const edit = async <T>(fn: () => Promise<T>) => {
    const ended = editStarted();
    const result = await fn();
    await new Promise((r) => setTimeout(r, 2000));
    seen.leaving = isLeaving(id);
    seen.moving = movedHere(id);
    viewShown();
    ended();
    return result;
  };
  return { edit, seen };
}

const task = { id: 'tRashed1', listId: 'list1', parent: null } as unknown as Task;

describe('rows a trash or Undo moves stay marked until the change is shown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('trashed: still leaving when a slow write lands', async () => {
    const { edit, seen } = slowEdit(task.id);
    const ws = {
      sel: { selectedId: null },
      data: {
        // (Not kept for the next start here, and no other tab does it.)
        keepAct: () => () => false,
        view: { subtasks: new Map(), tasks: new Map() },
        engine: () => null,
        edit,
      },
    };
    const done = new TaskActions(ws as unknown as Workspace).remove(task);
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(seen).toEqual({ leaving: true, moving: true });
    // Its time starts once shown, and then it goes.
    await vi.advanceTimersByTimeAsync(1500);
    expect([isLeaving(task.id), movedHere(task.id)]).toEqual([false, false]);
  });

  it('back from the trash: still moving when a slow write lands', async () => {
    const { edit, seen } = slowEdit(task.id);
    const done = restore({ updateItems: () => edit(() => write.slow()) } as never, [task]);
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(seen.moving).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(movedHere(task.id)).toBe(false);
  });

  it('a mark no edit follows (a card opening) ends on its own time', async () => {
    markMoving('cArdOpen', 600);
    await vi.advanceTimersByTimeAsync(600);
    expect(movedHere('cArdOpen')).toBe(false);
  });
});
