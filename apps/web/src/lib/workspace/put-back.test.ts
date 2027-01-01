// An Undo puts back what its action changed, and leaves what was changed again since (zrVb0iBW).
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveItem,
  purgeItems,
  SyncEngine,
  updateItem,
  updateItems,
  updateList,
  type RepeatRule,
  type Transport,
} from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  coloursBack,
  putBack,
  tagsBack,
  undoEach,
  undoItems,
  undoLists,
  writeLeft,
} from './put-back.js';

const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

async function setUp() {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const add = (title: string, more = {}) =>
    createItem(engine, list, { title, order: 'a1', ...more });
  const fields = async (id: string) => {
    const r = await engine.storage.get(id);
    if (r?.payload?.type !== 'item') throw new Error('no item');
    return r.payload.fields;
  };
  return { engine, add, fields };
}

describe('putBack', () => {
  // @feature:tasks.reschedule
  it('leaves a field alone that was changed again since, and puts back the rest', async () => {
    const { engine, add, fields } = await setUp();
    const a = await add('a', { priority: 1, tags: ['home'] });
    const b = await add('b', { priority: 1 });
    await updateItems(engine, [
      { id: a, changes: { priority: 3, tags: ['home', 'work'] } },
      { id: b, changes: { priority: 3 } },
    ]);
    const back = await putBack(engine, [
      { id: a, changes: { priority: 1, tags: ['home'] } },
      { id: b, changes: { priority: 1 } },
    ]);
    await updateItem(engine, a, { priority: 2, tags: ['home', 'work', 'urgent'] });
    await updateItems(engine, await back());
    expect((await fields(a)).priority).toBe(2);
    expect((await fields(a)).tags).toEqual(['home', 'urgent']);
    expect((await fields(b)).priority).toBe(1);
  });

  it("puts a rule back only when its end wasn't changed since", async () => {
    const { engine, add } = await setUp();
    const repeat = { freq: 'daily' as const, interval: 1 };
    const id = await add('r', { start: { date: '2030-01-07', time: null }, repeat });
    const was = [{ id, changes: { repeat } }];
    await updateItem(engine, id, { repeat: { ...repeat, interval: 2 } });
    const back = await putBack(engine, was);
    expect(await back()).toEqual(was);
    const ends: RepeatRule = { ...repeat, interval: 2, until: '2030-03-01' };
    await updateItem(engine, id, { repeat: ends });
    expect(await back()).toEqual([]);
  });

  // @feature:tasks.move
  it('finds a task moved to another list since', async () => {
    const { engine, add } = await setUp();
    const id = await add('a', { priority: 1 });
    await updateItem(engine, id, { priority: 3 });
    const back = await putBack(engine, [{ id, changes: { priority: 1 } }]);
    const other = await createList(engine, { name: 'Other', order: 'a2' });
    const to = await moveItem(engine, id, other);
    expect(await back()).toEqual([{ id, changes: { priority: 1 } }]);
    await updateItem(engine, to, { priority: 2 });
    expect(await back()).toEqual([]);
  });

  // @feature:tasks.due-date
  it('leaves the reminders of a date that was changed since', async () => {
    const { engine, add } = await setUp();
    const day = (date: string, time: string | null) => ({ date, time });
    const id = await add('a', { start: day('2030-01-07', null), reminders: [540] });
    await updateItem(engine, id, { start: day('2030-01-08', '10:00'), reminders: [0] });
    const back = await putBack(engine, [
      { id, changes: { start: day('2030-01-07', null), reminders: [540] } },
    ]);
    await updateItem(engine, id, { start: day('2030-01-09', '15:00') });
    expect(await back()).toEqual([]);
  });

  // @feature:tasks.due-date
  it('leaves Someday and This Evening alone when the date was changed since', async () => {
    const { engine, add } = await setUp();
    const day = (date: string) => ({ date, time: null });
    const id = await add('a', { someday: true });
    await updateItem(engine, id, { start: day('2030-01-08'), someday: false });
    const back = await putBack(engine, [
      { id, changes: { start: null, someday: true, evening: true } },
    ]);
    await updateItem(engine, id, { start: day('2030-01-09') });
    expect(await back()).toEqual([]);
  });

  it('goes on without a task that was deleted for good since', async () => {
    const { engine, add } = await setUp();
    const [a, b] = [await add('a', { priority: 3 }), await add('b', { priority: 3 })];
    const back = await putBack(engine, [
      { id: a, changes: { priority: 1 } },
      { id: b, changes: { priority: 1 } },
    ]);
    await purgeItems(engine, [a]);
    expect(await back()).toEqual([{ id: b, changes: { priority: 1 } }]);
  });

  it('leaves out a field the screen’s task doesn’t have', async () => {
    const { engine, add } = await setUp();
    const id = await add('a', { priority: 3 });
    const back = await putBack(engine, [{ id, changes: { priority: 1, snoozedUntil: undefined } }]);
    expect(await back()).toStrictEqual([{ id, changes: { priority: 1 } }]);
  });

  it('shows an Undo that failed as an edit that did', async () => {
    const failed = new Error('storage closed');
    const edit = vi.fn(async (write: () => Promise<unknown>) => {
      await expect(write()).rejects.toBe(failed);
    });
    const updateItems = vi.fn();
    await undoItems({ edit, updateItems } as never, () => Promise.reject(failed));
    expect(edit).toHaveBeenCalled();
    expect(updateItems).not.toHaveBeenCalled();
  });

  it('puts back everything when the tasks can’t be read right after the action', async () => {
    const { engine, add } = await setUp();
    const was = [{ id: await add('a'), changes: { priority: 1 } }];
    vi.spyOn(engine.storage, 'getMany').mockRejectedValueOnce(new Error('storage closed'));
    expect(await (await putBack(engine, was))()).toEqual(was);
  });
});

it('undoes the newest change first, and goes on past one that failed', async () => {
  const ran: string[] = [];
  const undo = (name: string) => async () => void ran.push(name);
  await undoEach([
    Promise.resolve([undo('first'), undo('second')]),
    Promise.reject(new Error('not stored')),
    Promise.resolve([undo('last')]),
  ]);
  expect(ran).toEqual(['last', 'second', 'first']);
});

it('takes back only the tags the action changed', () => {
  expect(tagsBack(['Work', 'home'], ['job', 'home'], ['job', 'urgent'])).toEqual([
    'urgent',
    'Work',
  ]);
  expect(tagsBack(['a', 'b'], ['b'], ['b', 'A'])).toEqual(['b', 'A']);
});

it('puts back only the colours the action changed', () => {
  expect(coloursBack({ work: 'red' }, { job: 'red' }, { job: 'red', urgent: 'blue' })).toEqual({
    work: 'red',
    urgent: 'blue',
  });
  expect(coloursBack({ work: 'red' }, { job: 'red' }, { job: 'green' })).toEqual({
    job: 'green',
    work: 'red',
  });
});

// @feature:tasks.delete
it('takes a task moved to another list since for one still there', async () => {
  const { engine, add } = await setUp();
  const other = await createList(engine, { name: 'Other', order: 'a1' });
  const [moved, kept, gone] = [await add('moved'), await add('kept'), await add('gone')];
  await moveItem(engine, moved, other);
  await engine.storage.remove([gone]);
  expect(await engine.storage.get(moved)).toBeUndefined();
  const updates = [moved, kept, gone].map((id) => ({ id, changes: { priority: 1 } }));
  const wrote = await writeLeft(engine, updates, (u) => updateItems(engine, u));
  expect(wrote.map((u) => u.id)).toEqual([moved, kept]);
});

describe('undoLists', () => {
  const three = async () => {
    const { engine } = await setUp();
    const at = '2026-12-16T11:00:00.000Z';
    const ids: string[] = [];
    for (const name of ['Home', 'Errands', 'Garden']) {
      const id = await createList(engine, { name, order: 'a1' });
      await updateList(engine, id, { deletedAt: at });
      ids.push(id);
    }
    const restore = (id: string) => updateList(engine, id, { deletedAt: null });
    const deletedAt = async (id: string) => {
      const payload = (await engine.storage.get(id))?.payload;
      return payload?.type === 'list' ? (payload.fields.deletedAt ?? null) : 'gone';
    };
    return { engine, ids, restore, deletedAt };
  };

  // @feature:areas.archive-delete
  it.each([0, 1, 2])('goes on past one deleted for good since (number %i)', async (gone) => {
    const { engine, ids, restore, deletedAt } = await three();
    await engine.storage.remove([ids[gone]!]);
    const back = await undoLists(engine, ids, restore);
    expect(back).toEqual(ids.filter((_, i) => i !== gone));
    const left = await Promise.all(ids.map(deletedAt));
    expect(left).toEqual(ids.map((_, i) => (i === gone ? 'gone' : null)));
  });

  // @feature:areas.archive-delete
  it('stops at a write that failed for another reason', async () => {
    const { engine, ids, restore, deletedAt } = await three();
    const full = (id: string) => (id === ids[1] ? Promise.reject(new Error('full')) : restore(id));
    await expect(undoLists(engine, ids, full)).rejects.toThrow('full');
    expect(await deletedAt(ids[2]!)).not.toBeNull();
  });

  // @feature:areas.archive-delete
  it('fails when none is left', async () => {
    const { engine, ids, restore } = await three();
    await engine.storage.remove(ids);
    await expect(undoLists(engine, ids, restore)).rejects.toThrow('No list');
  });
});
