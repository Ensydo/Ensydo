// MwduwHc4: a shopping list puts what's added under its group of the shop, remembers where people
// move things, for everyone in the list, and never breaks for two people offline or an older app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createItem,
  createList,
  createSection,
  deleteItem,
  deleteSection,
  duplicateList,
  generateKey,
  MemoryStorage,
  moveItem,
  buyAgain,
  oftenBought,
  project,
  setShoppingWords,
  sortShopping,
  SyncEngine,
  turnOffShopping,
  turnOnShopping,
  undoShoppingOff,
  undoShoppingOn,
  updateItem,
  updateItems,
  updateList,
  updateSection,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const WORDS = readFileSync(
  new URL('../../../../crates/ensydo-kernel/data/shopping-words.txt', import.meta.url),
  'utf8',
);
const DAY = 86_400_000;

/** One list on the server; `device({ old: true })` is an app that doesn't know shopping lists. */
async function world() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const clock = { now: Date.parse('2027-01-10T10:00:00Z') };
  const device = async ({ german = false, old = false } = {}) => {
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      clock: () => (clock.now += 1000),
      historyHoldMs: 0,
    });
    if (!old) setShoppingWords(engine, WORDS, german);
    return engine;
  };
  const a = await device();
  const list = await createList(a, { name: 'Shopping', order: 'a0' });
  const add = (engine: SyncEngine, title: string, values: { section?: string } = {}) =>
    createItem(engine, list, { title, order: 'a0', ...values });
  return { server, a, device, clock, list, add };
}

const shown = async (engine: SyncEngine, list: string, german = false) => {
  const view = project(await engine.storage.all(), { german: () => german });
  const l = view.lists.find((x) => x.id === list);
  const open = [...view.tasks.values()].filter(
    (t) => t.listId === list && !t.deletedAt && !t.completedAt,
  );
  const in_ = (section: string | null) =>
    open
      .filter((t) => (t.section ?? null) === section)
      .sort((x, y) => (x.order < y.order ? -1 : 1))
      .map((t) => t.title);
  // As a screen shows them: a group once something is in it.
  const groups = (l?.sections ?? [])
    .map((s) => [s.name, in_(s.id), s.group] as const)
    .filter(([, items, group]) => items.length || !group || !l?.shopping)
    .map(([name, items]) => [name, items] as const);
  return { shopping: l?.shopping, groups, none: in_(null), sections: l?.sections ?? [] };
};
const groupsOf = async (engine: SyncEngine, list: string, german = false) =>
  Object.fromEntries((await shown(engine, list, german)).groups);
const sectionId = async (engine: SyncEngine, list: string, name: string) => {
  const found = (await shown(engine, list)).sections.find((s) => s.name === name);
  if (!found) throw new Error(`no section ${name}`);
  return found.id;
};
const syncAll = async (...engines: SyncEngine[]) => {
  for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
};

describe('adding to a shopping list', () => {
  it('puts a thing under its group, in the order of a shop, and unknown ones under Other', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    for (const t of ['2 l Milch', 'Schnürsenkel', 'Butter (Weidemilch)', 'Äpfel', 'Hafermilch'])
      await add(a, t);
    const { groups, none, shopping } = await shown(a, list);
    expect(shopping).toBe(true);
    expect(groups).toEqual([
      ['Fruit and vegetables', ['Äpfel']],
      ['Dairy', ['2 l Milch', 'Butter (Weidemilch)']],
      ['Drinks', ['Hafermilch']],
      ['Other', ['Schnürsenkel']],
    ]);
    expect(none).toEqual([]);
  });

  it('leaves other lists, and an app without the words, as they were', async () => {
    const { a, list, device, add } = await world();
    await add(a, 'Milk');
    expect((await shown(a, list)).none).toEqual(['Milk']);
    await turnOnShopping(a, list);
    await a.sync();
    const old = await device({ old: true });
    await old.sync();
    await add(old, 'Bread');
    expect((await shown(old, list)).none).toEqual(['Bread']);
  });

  it('names the groups in each reader’s language, until someone renames one', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    await a.sync();
    const b = await device({ german: true });
    await b.sync();
    expect(await groupsOf(b, list, true)).toEqual({ Milchprodukte: ['Milk'] });
    await updateSection(a, await sectionId(a, list, 'Dairy'), { name: 'Fridge at the back' });
    await add(a, 'Butter');
    await syncAll(a, b);
    expect(await groupsOf(b, list, true)).toEqual({ 'Fridge at the back': ['Milk', 'Butter'] });
  });

  it('keeps the place a person gave it, and learns it only for a thing nobody knew', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const shoes = await createSection(a, list, { name: 'Shoe shop', order: 'b0' });
    await add(a, 'Schnürsenkel', { section: shoes });
    await add(a, 'Milk', { section: shoes });
    await add(a, '2 Schnürsenkel');
    await add(a, 'Milk');
    const groups = await groupsOf(a, list);
    expect(groups['Shoe shop']?.sort()).toEqual(['2 Schnürsenkel', 'Milk', 'Schnürsenkel']);
    expect(groups.Dairy).toEqual(['Milk']);
  });
});

describe('what a shopping list learns', () => {
  it('remembers a move, for the plural and other amounts and everyone in the list', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    const banana = await add(a, 'banana');
    await updateItem(a, banana, { section: await sectionId(a, list, 'Dairy') });
    await a.sync();
    const b = await device();
    await b.sync();
    await add(b, '3 bananas');
    expect((await groupsOf(b, list)).Dairy?.sort()).toEqual(['3 bananas', 'Milk', 'banana']);
  });

  it('does not learn from ticking, editing or a list that is none', async () => {
    const { a, list, add } = await world();
    const todo = await createSection(a, list, { name: 'Todo', order: 'a0' });
    const milk = await add(a, 'Milk');
    await updateItem(a, milk, { section: todo });
    await updateItems(a, [{ id: milk, changes: { completedAt: '2027-01-10T10:00:00Z' } }]);
    await updateItem(a, milk, { title: 'Oat milk' });
    const p = (await a.storage.get(list))?.payload;
    expect(Object.keys(p?.fields ?? {}).filter((k) => k.startsWith('word:'))).toEqual([]);
  });

  it('keeps both words two people teach it offline, and what an older app does not know', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    const [x, y] = [await add(a, 'Schnürsenkel'), await add(a, 'Geburtstagskarte')];
    await a.sync();
    const [b, old] = [await device(), await device({ old: true })];
    await syncAll(b, old);
    const dairy = await sectionId(a, list, 'Dairy');
    await updateItem(a, x, { section: dairy });
    await updateItem(b, y, { section: dairy });
    await updateList(old, list, { name: 'Food' });
    await syncAll(a, b, old);
    await add(a, 'Geburtstagskarte');
    await add(b, 'Schnürsenkel');
    await syncAll(a, b, old);
    for (const e of [a, b, old]) {
      expect((await groupsOf(e, list)).Dairy).toHaveLength(5);
      expect((await e.storage.get(list))?.payload?.fields).toMatchObject({ name: 'Food' });
    }
  });
});

describe('two people offline', () => {
  it('make the same group once, and keep every item', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await a.sync();
    const b = await device({ german: true });
    await b.sync();
    await add(a, 'Milk');
    await add(b, 'Butter');
    await add(b, 'Brot');
    await syncAll(a, b);
    for (const e of [a, b]) {
      const { groups } = await shown(e, list);
      expect(groups.map(([name, t]) => [name, [...t].sort()])).toEqual([
        ['Bakery', ['Brot']],
        ['Dairy', ['Butter', 'Milk']],
      ]);
    }
  });

  it('can move and tick the same thing', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Bread');
    const milk = await add(a, 'Milk');
    await a.sync();
    const b = await device();
    await b.sync();
    await updateItem(a, milk, { section: await sectionId(a, list, 'Bakery') });
    await updateItem(b, milk, { completedAt: '2027-01-10T10:00:00Z' });
    await syncAll(a, b);
    for (const e of [a, b]) {
      expect((await e.storage.get(milk))?.payload?.fields).toMatchObject({
        section: await sectionId(a, list, 'Bakery'),
        completedAt: '2027-01-10T10:00:00Z',
      });
    }
  });
});

describe('what an older app adds', () => {
  it('is sorted once, and where a person put it holds', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Bread');
    await a.sync();
    const [b, old] = [await device(), await device({ old: true })];
    await syncAll(b, old);
    const milk = await add(old, 'Milk');
    await syncAll(old, a, b);
    // One person moves it while the other's device sorts it, later.
    await updateItem(b, milk, { section: await sectionId(a, list, 'Bakery') });
    expect(await sortShopping(a)).toBe(1);
    await syncAll(a, b, old);
    for (const e of [a, b, old]) {
      expect((await groupsOf(e, list)).Bakery?.sort()).toEqual(['Bread', 'Milk']);
    }
    expect(await sortShopping(a)).toBe(0);
    expect(await sortShopping(b)).toBe(0);
  });

  it('is sorted after a move from another list, but not a thing taken out of every group', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const other = await createList(a, { name: 'Home', order: 'a1' });
    const milk = await createItem(a, other, { title: 'Milk', order: 'a0' });
    await moveItem(a, milk, list);
    expect(await groupsOf(a, list)).toEqual({ Dairy: ['Milk'] });
    const bread = await add(a, 'Bread');
    await updateItem(a, bread, { section: null });
    expect(await sortShopping(a, list)).toBe(0);
    expect((await shown(a, list)).none).toEqual(['Bread']);
  });
});

describe('groups people change', () => {
  it('follow a rename and a new order', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    await add(a, 'Apples');
    await updateSection(a, await sectionId(a, list, 'Dairy'), { name: 'Fridge', order: 'Zy' });
    await add(a, 'Butter');
    expect((await shown(a, list)).groups.map(([name]) => name)).toEqual([
      'Fridge',
      'Fruit and vegetables',
    ]);
    expect((await groupsOf(a, list)).Fridge).toEqual(['Milk', 'Butter']);
  });

  it('stay deleted: their things go under Other, on both devices', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    await a.sync();
    const [b, old] = [await device(), await device({ old: true })];
    await syncAll(b, old);
    await deleteSection(old, await sectionId(a, list, 'Dairy'));
    await syncAll(old, b);
    await add(b, 'Butter');
    expect((await groupsOf(b, list)).Dairy).toBeUndefined();
    expect((await groupsOf(b, list)).Other).toEqual(['Butter']);
    await deleteSection(b, await sectionId(b, list, 'Other'));
    await add(b, 'Cheese');
    expect((await shown(b, list)).none).toContain('Cheese');
  });
});

describe('turning it on and off', () => {
  it('uses the sections that are there, leaves what is in one, and one Undo takes all back', async () => {
    const { a, list, add } = await world();
    const veg = await createSection(a, list, { name: 'Gemüse', order: 'a0' });
    const party = await createSection(a, list, { name: 'Party', order: 'a1' });
    await add(a, 'Butter', { section: party });
    await add(a, 'Milk');
    await add(a, 'Apples');
    const before = await shown(a, list);
    const done = await turnOnShopping(a, list);
    const on = await groupsOf(a, list);
    expect(on.Party).toEqual(['Butter']);
    expect(on.Gemüse).toEqual(['Apples']);
    expect(on.Dairy).toEqual(['Milk']);
    expect(await turnOnShopping(a, list)).toBeNull();
    await undoShoppingOn(a, list, done);
    const after = await shown(a, list);
    expect(after.groups).toEqual(before.groups);
    expect(after.none.sort()).toEqual(before.none.sort());
    expect(after.shopping).toBeUndefined();
    expect(after.sections.map((s) => s.id)).toEqual([veg, party]);
  });

  it('keeps on Undo what was put into a new group meanwhile', async () => {
    const { a, list, add } = await world();
    await add(a, 'Milk');
    const done = await turnOnShopping(a, list);
    await add(a, 'Butter');
    await undoShoppingOn(a, list, done);
    const { groups, none } = await shown(a, list);
    expect(groups).toEqual([['Dairy', ['Butter']]]);
    expect(none).toEqual(['Milk']);
  });

  it('keeps groups, things and what it learned when it is turned off, and on again', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    await add(a, 'Milk');
    const lace = await add(a, 'Schnürsenkel');
    await updateItem(a, lace, { section: await sectionId(a, list, 'Dairy') });
    const names = async () => (await shown(a, list)).sections.map((s) => s.name);
    const all = await names();
    const done = await turnOffShopping(a, list);
    expect((await shown(a, list)).shopping).toBeUndefined();
    expect(await names()).toEqual(['Dairy']);
    await add(a, 'Bread');
    expect((await shown(a, list)).none).toEqual(['Bread']);
    await undoShoppingOff(a, list, done);
    expect((await shown(a, list)).shopping).toBe(true);
    expect(await names()).toEqual(all);
    await add(a, 'Frozen peas');
    expect((await groupsOf(a, list)).Frozen).toEqual(['Frozen peas']);
    await turnOffShopping(a, list);
    await turnOnShopping(a, list);
    await add(a, 'Schnürsenkel');
    const groups = await groupsOf(a, list);
    expect(groups.Dairy).toHaveLength(3);
    expect(groups.Bakery).toEqual(['Bread']);
  });

  it('has every group to move to, and turned off only takes away its own empty ones', async () => {
    const { a, list, add } = await world();
    const bread = await createSection(a, list, { name: 'Bakery', order: 'a0' });
    await turnOnShopping(a, list);
    const lace = await add(a, 'Schnürsenkel');
    await updateItem(a, lace, { section: await sectionId(a, list, 'Household') });
    await updateSection(a, await sectionId(a, list, 'Pets'), { name: 'For Rex' });
    await turnOffShopping(a, list);
    const { sections, groups } = await shown(a, list);
    expect(sections.map((s) => s.name).sort()).toEqual(['Bakery', 'For Rex', 'Household']);
    expect(sections.map((s) => s.id)).toContain(bread);
    expect(Object.fromEntries(groups).Household).toEqual(['Schnürsenkel']);
  });

  it('goes along with a duplicate of the list, what it learned too', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const shoes = await createSection(a, list, { name: 'Shoe shop', order: 'b0' });
    const lace = await add(a, 'Schnürsenkel');
    await updateItem(a, lace, { section: shoes });
    await add(a, 'Milk');
    const { id } = await duplicateList(a, list, { name: 'Copy', order: 'a5' });
    await createItem(a, id, { title: 'Schnürsenkel', order: 'a0' });
    await createItem(a, id, { title: 'Butter', order: 'a0' });
    const { shopping, groups } = await shown(a, id);
    expect(shopping).toBe(true);
    const named = Object.fromEntries(groups);
    expect(named['Shoe shop']).toHaveLength(2);
    expect(named.Dairy).toHaveLength(2);
    // Its own sections, not the first list's.
    expect((await groupsOf(a, list))['Shoe shop']).toHaveLength(1);
  });
});

describe('turned on by one and off by another, offline', () => {
  it('has its groups again for what is added', async () => {
    const { a, device, list, add } = await world();
    await add(a, 'Milk');
    await a.sync();
    const b = await device();
    await b.sync();
    // The same groups on both; the one's Undo deletes them, the other's list stays on.
    await undoShoppingOn(a, list, await turnOnShopping(a, list));
    await turnOnShopping(b, list);
    await syncAll(a, b, a);
    for (const e of [a, b]) {
      expect((await shown(e, list)).shopping).toBe(true);
      await sortShopping(e);
    }
    await syncAll(a, b, a);
    await add(a, 'Butter');
    await add(b, 'Bread');
    await syncAll(a, b, a);
    for (const e of [a, b])
      expect(await groupsOf(e, list)).toEqual({ Dairy: ['Milk', 'Butter'], Bakery: ['Bread'] });
  });

  it('keeps what was put into a group the other took away as empty', async () => {
    const { a, device, list, add } = await world();
    await turnOnShopping(a, list);
    await a.sync();
    const b = await device();
    await b.sync();
    const off = await turnOffShopping(a, list);
    await add(b, 'Butter');
    await syncAll(a, b, a);
    expect((await shown(a, list)).shopping).toBeUndefined();
    const open = [...project(await a.storage.all()).tasks.values()].map((t) => t.title);
    expect(open).toEqual(['Butter']);
    await undoShoppingOff(a, list, off);
    await syncAll(a, b);
    for (const e of [a, b]) expect(await groupsOf(e, list)).toEqual({ Dairy: ['Butter'] });
  });

  it('leaves a move made meanwhile where the person put it', async () => {
    const { a, device, list, add } = await world();
    const party = await createSection(a, list, { name: 'Party', order: 'a1' });
    const milk = await add(a, 'Milk');
    await a.sync();
    const b = await device();
    await b.sync();
    await updateItem(b, milk, { section: party });
    const done = await turnOnShopping(a, list);
    await syncAll(a, b, a);
    for (const e of [a, b]) expect(await groupsOf(e, list)).toEqual({ Party: ['Milk'] });
    await undoShoppingOn(a, list, done);
    expect(await groupsOf(a, list)).toEqual({ Party: ['Milk'] });
  });

  it('leaves an item whose section has not arrived yet where the person put it', async () => {
    const { a, list } = await world();
    const item = await createItem(a, list, { title: 'apples', order: 'V' });
    // As after a sync that broke off: the item is here, the section it was put in is not.
    await updateItem(a, item, { section: '6b1f7a52-0c1f-4c5e-9d0e-3a7c1d2e4f50' });
    await turnOnShopping(a, list);
    const at = async () =>
      ((await a.storage.get(item))!.payload as { fields: { section?: string } }).fields.section;
    expect(await at()).toBe('6b1f7a52-0c1f-4c5e-9d0e-3a7c1d2e4f50');
  });
});

describe('what it reads and what may fail', () => {
  it('does not learn from putting in order what is in a deleted section', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const lace = await add(a, 'Schnürsenkel');
    await updateItem(a, lace, { section: await sectionId(a, list, 'Household') });
    await deleteSection(a, await sectionId(a, list, 'Household'));
    await updateItem(a, lace, { section: null, order: 'a5' });
    const record = await a.storage.get(list);
    const fields = record!.payload!.fields as Record<string, unknown>;
    expect(fields['word:schnursenkel']).toBe('household');
  });

  it('adds and deletes even when the list cannot be written beside it', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const pets = await sectionId(a, list, 'Pets');
    const modify = a.storage.modify.bind(a.storage);
    a.storage.modify = (ids, fn) =>
      ids.includes(list) ? Promise.reject(new Error('full')) : modify(ids, fn);
    await add(a, 'Schnürsenkel', { section: pets });
    expect((await groupsOf(a, list)).Pets).toEqual(['Schnürsenkel']);
    await deleteSection(a, pets);
    expect((await groupsOf(a, list)).Pets).toBeUndefined();
  });

  it('does not read the list for putting something in order where it is', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    const butter = await add(a, 'Butter');
    const dairy = await sectionId(a, list, 'Dairy');
    let reads = 0;
    const { storage } = a;
    const hotOf = storage.hotOf.bind(storage);
    storage.hotOf = (...of) => {
      reads++;
      return hotOf(...of);
    };
    await updateItems(a, [{ id: butter, changes: { order: 'a5', section: dairy } }]);
    expect(reads).toBe(0);
  });

  /** The next read of the list syncs right after it: what's written is newer than what was read. */
  const syncsWhileReading = (a: SyncEngine, how: 'bySpace' | 'hotOf' = 'bySpace') => {
    const { storage } = a;
    const reads = storage[how].bind(storage);
    storage[how] = async (space: string) => {
      storage[how] = reads;
      const read = await reads(space);
      await a.sync();
      return read;
    };
  };

  it('keeps the newest round when a sync comes in while it is turned off', async () => {
    const { a, device, list } = await world();
    await turnOnShopping(a, list);
    const b = await device();
    await syncAll(a, b);
    // Another device turns it off and on again: round 2, which arrives while this one reads.
    await turnOffShopping(b, list);
    await turnOnShopping(b, list);
    await b.sync();
    syncsWhileReading(a);
    await turnOffShopping(a, list);
    const l = await a.storage.get(list);
    expect(l?.payload?.fields.shopping).toMatchObject({ on: false, round: 2 });
  });

  it('keeps the newest round when a sync comes in while it is turned on', async () => {
    const { a, device, list } = await world();
    const b = await device();
    await syncAll(a, b);
    await turnOnShopping(b, list);
    await turnOffShopping(b, list);
    await turnOnShopping(b, list);
    await b.sync();
    syncsWhileReading(a, 'hotOf');
    await turnOnShopping(a, list);
    const l = await a.storage.get(list);
    expect(l?.payload?.fields.shopping).toMatchObject({ on: true, round: 2 });
  });

  it('keeps the newest round when a sync comes in while turning it on is undone', async () => {
    const { a, device, list } = await world();
    const done = await turnOnShopping(a, list);
    const b = await device();
    await syncAll(a, b);
    await turnOffShopping(b, list);
    await turnOnShopping(b, list);
    await b.sync();
    syncsWhileReading(a);
    await undoShoppingOn(a, list, done);
    const l = await a.storage.get(list);
    expect(l?.payload?.fields.shopping).toMatchObject({ on: false, round: 2 });
  });

  it('adds, moves and buys again without reading what was done long ago', async () => {
    const { a, list, add } = await world();
    await turnOnShopping(a, list);
    a.storage.bySpace = () => Promise.reject(new Error('the whole list was read'));
    a.storage.all = () => Promise.reject(new Error('everything was read'));
    const lace = await add(a, 'Schnürsenkel');
    await updateItem(a, lace, {
      section: (await a.storage.get(await add(a, 'Milk')))!.payload!.fields.section as string,
    });
    await buyAgain(a, list, 'Butter');
    expect(await sortShopping(a)).toBe(0);
  });
});

describe('before the words are loaded', () => {
  it('an item added has no section, and is sorted once they are', async () => {
    const { a, device, list } = await world();
    await turnOnShopping(a, list);
    await a.sync();
    const b = await device({ old: true });
    await b.sync();
    await createItem(b, list, { title: 'Milk', order: 'a0', section: null });
    expect((await shown(b, list)).none).toEqual(['Milk']);
    setShoppingWords(b, WORDS, false);
    expect(await sortShopping(b, list)).toBe(1);
    expect(await groupsOf(b, list)).toEqual({ Dairy: ['Milk'] });
  });
});

describe('its icon', () => {
  it('is a cart until it has one of its own', async () => {
    const { a, list } = await world();
    const icon = async () =>
      project(await a.storage.all()).lists.find((l) => l.id === list)?.icon ?? null;
    expect(await icon()).toBe(null);
    await turnOnShopping(a, list);
    expect(await icon()).toBe('lucide:shopping-cart');
    await updateList(a, list, { icon: 'emoji:🥕' });
    expect(await icon()).toBe('emoji:🥕');
    await updateList(a, list, { icon: null });
    await turnOffShopping(a, list);
    expect(await icon()).toBe(null);
  });
});

describe('often bought', () => {
  it('is what was ticked here on two days or more and is not on the list', async () => {
    const { a, clock, list, add } = await world();
    await turnOnShopping(a, list);
    const buy = async (title: string) => {
      const id = await add(a, title);
      await updateItem(a, id, { completedAt: new Date(clock.now).toISOString() });
      return id;
    };
    await buy('Milk');
    await buy('Bread');
    await buy('Salt');
    await buy('Salt');
    clock.now += 3 * DAY;
    await buy('2 l Milk');
    await buy('breads');
    clock.now += 3 * DAY;
    await buy('Milk');
    expect(await oftenBought(a, list)).toEqual(['Milk', 'breads']);
    const open = await add(a, '1 milk');
    expect(await oftenBought(a, list)).toEqual(['breads']);
    await deleteItem(a, open);
    expect(await oftenBought(a, list)).toEqual(['Milk', 'breads']);
    // One tap puts it back under its group; a second one doesn't double it.
    const again = await buyAgain(a, list, 'Milk');
    expect(await buyAgain(a, list, 'Milk')).toBe(again);
    expect((await groupsOf(a, list)).Dairy).toHaveLength(1);
    const other = await createList(a, { name: 'Other', order: 'a1' });
    expect(await oftenBought(a, other)).toEqual([]);
  });
});
