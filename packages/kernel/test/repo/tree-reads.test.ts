// gtxA0Pmu: moving, trashing, duplicating and purging a task read and decrypted its list's whole
// space (tasks, comments, history: a busy 12k-record space, ~0.5 s each) to walk its subtasks, once
// per moved task for its comments. They walk the tree by index now (StorageAdapter.childrenOf).
import { describe, expect, it, vi } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import {
  createComment,
  createItem,
  createList,
  descendantIds,
  duplicateItem,
  moveTree,
  purgeItems,
  trashTree,
  updateItem,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

async function setUp() {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const other = await createList(engine, { name: 'Other', order: 'a1' });
  const add = (title: string, order: string, parent: string | null = null) =>
    createItem(engine, list, { title, order, parent });
  // The rest of a big list, which none of these need.
  for (let i = 0; i < 20; i++) await add(`filler ${i}`, `b${i + 10}`);
  const root = await add('root', 'a1');
  const kid = await add('kid', 'a0', root);
  const grandkid = await add('grandkid', 'a0', kid);
  // (Closer than the order a task put last would get: 'a1'.)
  const kid2 = await add('kid2', 'a0V', root);
  const after = await add('after', 'a2');
  await createComment(engine, root, { body: 'on root', author: FAKE_USER_ID });
  await createComment(engine, grandkid, { body: 'on grandkid', author: FAKE_USER_ID });
  const bySpace = vi.spyOn(engine.storage, 'bySpace');
  const all = vi.spyOn(engine.storage, 'all');
  /** Whole reads of a space or of everything since the last look */
  const wholeReads = () => {
    const n = bySpace.mock.calls.length + all.mock.calls.length;
    bySpace.mockClear();
    all.mockClear();
    return n;
  };
  const titles = async () => {
    const view = project(await engine.storage.all());
    wholeReads();
    return view;
  };
  return { engine, list, other, root, kid, grandkid, kid2, after, wholeReads, titles };
}

/** A task as it's stored: its list and fields (what's empty isn't written) */
async function item(engine: SyncEngine, id: string) {
  const r = (await engine.storage.get(id))!;
  return {
    list: r.spaceId,
    deletedAt: null,
    assignee: null,
    assignedBy: null,
    ...(r.payload as { fields: Record<string, unknown> }).fields,
  };
}

describe("a task's tree is read by index, not its list's whole space", () => {
  it('walks its subtasks', async () => {
    const { engine, root, kid, grandkid, kid2, wholeReads } = await setUp();
    expect(await descendantIds(engine, root)).toEqual([kid, grandkid, kid2]);
    expect(await descendantIds(engine, kid)).toEqual([grandkid]);
    expect(wholeReads()).toBe(0);
  });

  it('trashes a task with its subtasks', async () => {
    const { engine, root, kid, grandkid, kid2, wholeReads } = await setUp();
    expect(await trashTree(engine, root)).toEqual([root, kid, grandkid, kid2]);
    expect(wholeReads()).toBe(0);
  });

  it('moves a task with its subtasks and comments to another list', async () => {
    const { engine, root, other, wholeReads, titles } = await setUp();
    const copy = await moveTree(engine, root, other);
    expect(wholeReads()).toBe(0);
    const view = await titles();
    const moved = [...view.tasks.values()].filter((t) => t.listId === other);
    expect(moved.map((t) => t.title).sort()).toEqual(['grandkid', 'kid', 'kid2', 'root']);
    const byTitle = (t: string) => moved.find((x) => x.title === t)!;
    expect(byTitle('kid').parent).toBe(copy);
    expect(byTitle('grandkid').parent).toBe(byTitle('kid').id);
    // Their comments came along, the old records are gone.
    const comments = (await engine.storage.all())
      .flatMap((r) => (r.payload?.type === 'comment' ? [r] : []))
      .map((r) => [r.spaceId, r.payload?.type === 'comment' && r.payload.fields.body]);
    expect(comments.sort()).toEqual([
      [other, 'on grandkid'],
      [other, 'on root'],
    ]);
    expect(view.tasks.has(root)).toBe(false);
  });

  it('moved under another task of its own list, it stays the same task with its subtasks', async () => {
    const { engine, list, root, kid, kid2, after, titles } = await setUp();
    expect(await moveTree(engine, root, list, after)).toBe(root);
    const view = await titles();
    expect(view.subtasks.get(after)!.map((t) => t.id)).toEqual([root]);
    expect(view.subtasks.get(root)!.map((t) => t.id)).toEqual([kid, kid2]);
  });

  it('duplicates a subtask right below it', async () => {
    const { engine, kid, kid2, root, wholeReads, titles } = await setUp();
    const { id } = await duplicateItem(engine, kid);
    expect(wholeReads()).toBe(0);
    const view = await titles();
    const under = view.subtasks.get(root)!.map((t) => t.id);
    // Between kid and kid2, with its own subtask.
    expect(under).toEqual([kid, id, kid2]);
    expect(view.subtasks.get(id)!.map((t) => t.title)).toEqual(['grandkid']);
  });

  it('duplicates a top-level task before the next one the caller names, or finds it', async () => {
    const { engine, root, after, wholeReads, titles } = await setUp();
    const given = await duplicateItem(engine, root, { next: 'a2' });
    expect(wholeReads()).toBe(0);
    // Without it (the CLI), it reads the list to find the next one.
    const found = await duplicateItem(engine, root);
    expect(wholeReads()).toBeGreaterThan(0);
    // Moved up meanwhile: the one named isn't after it any more.
    const stale = await duplicateItem(engine, root, { next: 'a0' });
    // One with others above it.
    const later = await duplicateItem(engine, after);
    const view = await titles();
    const order = (id: string) => view.tasks.get(id)!.order;
    for (const copy of [given.id, found.id, stale.id])
      expect(order(copy) > order(root) && order(copy) < order(after)).toBe(true);
    expect(order(later.id) > order(after) && order(later.id) < 'b10').toBe(true);
  });

  it('purges tasks with their comments', async () => {
    const { engine, root, kid, grandkid, kid2, wholeReads } = await setUp();
    await purgeItems(engine, [root, kid, grandkid, kid2]);
    expect(wholeReads()).toBe(0);
    const left = await engine.storage.all();
    expect(left.some((r) => r.payload?.type === 'comment')).toBe(false);
    expect(left.some((r) => [root, kid, grandkid, kid2].includes(r.id))).toBe(false);
  });

  it('follows a task moved under another since', async () => {
    const { engine, root, kid, grandkid, kid2, after, wholeReads } = await setUp();
    await updateItem(engine, after, { parent: grandkid });
    expect(await descendantIds(engine, root)).toEqual([kid, grandkid, after, kid2]);
    expect(wholeReads()).toBe(0);
  });

  it("leaves a subtask's trash and another list's tasks out of what goes along", async () => {
    const { engine, list, other, root, kid, grandkid, kid2 } = await setUp();
    // Two devices at once: one moved the root's subtask away, one put a task under it there.
    const elsewhere = await createItem(engine, other, {
      title: 'theirs',
      order: 'a0',
      parent: root,
    });
    await updateItem(engine, kid2, { deletedAt: '2026-12-01T08:00:00Z' });
    expect(await descendantIds(engine, root)).toEqual([kid, grandkid]);
    await trashTree(engine, root);
    expect(await item(engine, elsewhere)).toMatchObject({ list: other, deletedAt: null });
    // Put there on its own: still from then, not with the root's.
    expect(await item(engine, kid2)).toMatchObject({
      list,
      deletedAt: '2026-12-01T08:00:00Z',
    });
  });
});
