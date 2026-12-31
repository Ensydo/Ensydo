import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The Undo offered last */
const offered = vi.hoisted(() => ({ undo: (() => {}) as () => unknown }));
vi.mock('#lib/undo.js', () => ({
  undoable: (_: string, undo: () => unknown) => void (offered.undo = undo),
}));
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: {} }));
vi.mock('#lib/app.svelte.js', () => ({ app: {} }));
vi.mock('./actions.svelte.js', () => ({ restore: () => {} }));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  updateItem: async () => {},
}));
import { BatchActions } from './batch.svelte.js';
import type { Place } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** Tasks a and b, picked, each in a list of its own */
function setUp() {
  const task = (id: string, listId: string) => ({ id, listId, section: null, parent: null });
  const lists = ['one', 'two', 'three'].map((id) => ({ id, lookOnly: false }));
  const movedBack: string[] = [];
  const ws = {
    sel: { picked: new Set(['a', 'b']), pickedTasks: [task('a', 'one'), task('b', 'two')] },
    model: { listNames: new Map() },
    data: {
      view: { lists },
      engine: () => ({ storage: { get: async () => ({}) } }),
      edit: <T>(fn: () => Promise<T>) => fn(),
    },
    act: {
      descendants: () => [],
      moveTree: async (
        id: string,
        _to: string,
        _parent: null,
        moved: (from: string, to: string, was: Place) => void,
      ) => {
        const listId = id === 'a' ? 'one' : 'two';
        moved(id, `${id}2`, { listId, section: null, parent: null });
        return `${id}2`;
      },
      moveBack: async (id: string) => void movedBack.push(id),
    },
  };
  const batch = new BatchActions(ws as unknown as Workspace);
  const looks = (id: string) => (lists.find((l) => l.id === id)!.lookOnly = true);
  return { onmove: batch.actions.onmove, looks, movedBack };
}

// @feature:tasks.batch-actions @feature:share.look-only
describe('Undo of several tasks moved to another list', () => {
  beforeEach(() => void (offered.undo = () => {}));

  it('puts each back where it was', async () => {
    const t = setUp();
    await t.onmove('three');
    await offered.undo();
    expect(t.movedBack).toEqual(['a2', 'b2']);
  });

  it('leaves the one whose list can only be looked at since, and puts the other back', async () => {
    const t = setUp();
    await t.onmove('three');
    t.looks('one');
    await offered.undo();
    expect(t.movedBack).toEqual(['b2']);
  });

  it('tries them when none can go back, so it is refused and said', async () => {
    const t = setUp();
    await t.onmove('three');
    t.looks('three');
    await offered.undo();
    expect(t.movedBack).toEqual(['a2', 'b2']);
  });
});
