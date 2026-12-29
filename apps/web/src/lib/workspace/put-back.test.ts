// An Undo puts back what its action changed, and leaves what was changed again since (zrVb0iBW).
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  SyncEngine,
  updateItem,
  updateItems,
  type RepeatRule,
  type Transport,
} from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import { coloursBack, putBack, tagsBack } from './put-back.js';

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

  it('puts back everything when the tasks can’t be read right after the action', async () => {
    const { engine, add } = await setUp();
    const was = [{ id: await add('a'), changes: { priority: 1 } }];
    vi.spyOn(engine.storage, 'getMany').mockRejectedValueOnce(new Error('storage closed'));
    expect(await (await putBack(engine, was))()).toEqual(was);
  });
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
