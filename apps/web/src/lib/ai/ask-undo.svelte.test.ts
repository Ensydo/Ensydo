import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The last Ask change kept for the undo */
const kept = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./ask.svelte', () => ({
  aiStore: () => Promise.resolve({ setLastChange: (v: unknown) => void (kept.last = v) }),
}));
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({
  app: { spaces: [], tagColors: {}, setTagColors: () => {}, membersOf: () => [] },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  SyncEngine,
  type Task,
  updateItems,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../../../packages/test-support/src/fake-server';
import { TaskActions } from '../workspace/actions.svelte.js';
import type { Workspace } from '../workspace/workspace.svelte.js';
import { applyChanges, undoChanges, type Write } from './ask-changes';

/** Two devices of one account; Ask on the first has moved `x` from the shared list to a third */
async function asked() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(), await device()];
  const shared = await createList(a, { name: 'Shared', order: 'a0' });
  const priv = await createList(a, { name: 'Private', order: 'a1' });
  const third = await createList(a, { name: 'Third', order: 'a2' });
  await createItem(a, shared, { title: 'x', order: 'a0', section: 's1' });

  const tasks = new Map<string, Task>();
  const stored = async () =>
    (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'item'
        ? [
            {
              ...r.payload.fields,
              id: r.id,
              listId: r.spaceId,
              section: r.payload.fields.section ?? null,
              formerIds: r.payload.fields.formerIds ?? [],
            } as unknown as Task,
          ]
        : [],
    );
  /** The screen shows what the device has now */
  const show = async () => {
    tasks.clear();
    for (const t of await stored()) tasks.set(t.id, t);
  };
  const edit = async <T>(fn: () => Promise<T>) => {
    const done = await fn();
    await show();
    return done;
  };
  const parts = {
    sel: { selectedId: null },
    nav: { isNotebook: () => false },
    data: {
      view: { lists: [], tasks, subtasks: new Map() },
      engine: () => a,
      edit,
      updateItems: (u: Parameters<typeof updateItems>[1]) => edit(() => updateItems(a, u)),
    },
    act: undefined as unknown as TaskActions,
  };
  const ws = parts as unknown as Workspace;
  parts.act = new TaskActions(ws);
  await show();
  /** The one task as it's stored */
  const x = async () => {
    const all = await stored();
    expect(all).toHaveLength(1);
    return all[0]!;
  };
  const into = async (before: string, after: string): Promise<Write[]> => [
    { id: (await x()).id, title: 'x', fields: [{ field: 'list', before, after }] },
  ];

  const applied = (await applyChanges(ws, await into(shared, third)))!;
  expect(await x()).toMatchObject({ listId: third });
  /** The other device moves it on to the private list, and that arrives here */
  const movedOn = async () => {
    await a.sync();
    await b.sync();
    await moveTree(b, (await x()).id, priv);
    await b.sync();
    await a.sync();
  };
  return { ws, x, show, applied, movedOn, shared, priv, third, undo: await into(third, shared) };
}

describe('Undo of a move by Ask', () => {
  beforeEach(() => {
    kept.last = null;
  });

  it('puts the task back into its list and section', async () => {
    const { ws, x, applied, undo, shared } = await asked();
    await undoChanges(ws, applied, undo);
    expect(await x()).toMatchObject({ listId: shared, section: 's1' });
    expect(kept.last).toBeNull();
  });

  it('leaves one alone that another device has moved on, before the screen shows it', async () => {
    const { ws, x, applied, undo, movedOn, priv } = await asked();
    await movedOn();
    await undoChanges(ws, applied, undo);
    expect(await x()).toMatchObject({ listId: priv });
  });

  it('leaves one alone that has moved on since the preview, shown by now', async () => {
    const { ws, x, show, applied, undo, movedOn, priv } = await asked();
    await movedOn();
    await show();
    await undoChanges(ws, applied, undo);
    expect(await x()).toMatchObject({ listId: priv });
  });
});
