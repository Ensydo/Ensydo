// changeChecklist: the kernel half of the core's `checklist` Events (DR-2, gohxtBNy), as the web's
// checklist editor calls it.
import { describe, expect, it } from 'vitest';
import {
  changeChecklist,
  checklistItems,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';

async function setUp() {
  const e = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });
  const list = await createList(e, { name: 'List', order: 'a1' });
  const task = await createItem(e, list, { title: 'Shop', order: 'a1' });
  await updateItem(e, task, { checklistMode: true });
  const lines = async () => {
    const r = await e.storage.get(task);
    const fields = r!.payload!.type === 'item' ? r!.payload!.fields : ({} as never);
    return checklistItems(fields.checklist as never) as { id: string; text: string }[];
  };
  const texts = async () => (await lines()).map((l) => l.text);
  return { e, task, lines, texts };
}

describe('changeChecklist', () => {
  it('adds, edits, moves, deletes and restores a line', async () => {
    const { e, task, lines, texts } = await setUp();
    const a = await changeChecklist(e, task, { op: 'add', text: 'milk' });
    const b = await changeChecklist(e, task, { op: 'add', text: 'eggs', line: 'b1' });
    expect(b).toBe('b1');
    expect(await changeChecklist(e, task, { op: 'add', text: '  ' })).toBeNull();
    // An empty line with its ID picked: the line Enter opens to type into.
    await changeChecklist(e, task, { op: 'add', text: '', after: a, line: 'n1' });
    expect(await texts()).toEqual(['milk', '', 'eggs']);
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: 'oat\nmilk' });
    expect(await texts()).toEqual(['milk', 'oat milk', 'eggs']);
    await changeChecklist(e, task, { op: 'move', line: 'b1', to: 0 });
    expect(await texts()).toEqual(['eggs', 'milk', 'oat milk']);
    expect(await changeChecklist(e, task, { op: 'move', line: 'b1', to: 0 })).toBeNull();
    await changeChecklist(e, task, { op: 'delete', line: a! });
    expect(await texts()).toEqual(['eggs', 'oat milk']);
    await changeChecklist(e, task, { op: 'restore', line: a! });
    expect(await texts()).toEqual(['eggs', 'milk', 'oat milk']);
    await changeChecklist(e, task, { op: 'tick', line: 'b1', done: true });
    expect((await lines()).map((l) => l.id).at(-1)).toBe('b1');
  });

  it('does nothing to a task that is gone, or a line that is not there', async () => {
    const { e, task } = await setUp();
    expect(await changeChecklist(e, 'nope', { op: 'add', text: 'x' })).toBeNull();
    expect(await changeChecklist(e, task, { op: 'edit', line: 'nope', text: 'x' })).toBeNull();
    expect(await changeChecklist(e, task, { op: 'restore', line: 'nope' })).toBeNull();
  });
});
