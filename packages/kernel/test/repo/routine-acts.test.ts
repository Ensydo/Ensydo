// What the web calls for a routine as a whole (its place, its description) and the categories the
// Routines page groups them by, cF33YnGC: the same functions as the core's `routine` Events.
import { describe, expect, it } from 'vitest';
import {
  addHabitCategory,
  createArea,
  createHabit,
  createItem,
  createList,
  describeHabit,
  generateKey,
  habitOf,
  MemoryStorage,
  moveHabit,
  moveHabitToOwnList,
  placeHabitCategory,
  renameHabitCategory,
  setCheckin,
  setHabitCategoryGone,
  SyncEngine,
  updateHabit,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

const DAY = '2025-11-03';

/** Two devices of one account with a list and a routine of the user's own; `storage`: a's */
async function setUp(storage: MemoryStorage = new MemoryStorage()) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = (on: MemoryStorage = new MemoryStorage()) =>
    SyncEngine.create({
      storage: on,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(storage), await device()];
  const home = await createList(a, { name: 'Home', order: 'a1' });
  const read = await routine(a, 'Read');
  await setCheckin(a, read, DAY, { count: 2 });
  const settle = async (...engines: SyncEngine[]) => {
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
  };
  await settle(a, b);
  return { server, a, b, home, read, device, settle };
}
type SetUp = Awaited<ReturnType<typeof setUp>>;

const routine = (e: SyncEngine, name: string, list: string | null = null) =>
  createHabit(e, { name, order: 'a0', startDate: '2025-11-01' }, list);
/** A list Share made for a routine, with it in it */
async function ownList(e: SyncEngine, name: string) {
  const list = await createList(e, { name, order: 'a5', forRoutine: true });
  return { list, id: await routine(e, name, list) };
}

/** The live records of a type: ID, space and fields */
const all = async (e: SyncEngine, type: string) =>
  (await e.storage.all()).flatMap((r) => {
    const fields = r.payload?.fields as Record<string, unknown> | undefined;
    return r.payload?.type === type && fields && !fields.deletedAt
      ? [{ id: r.id, space: r.spaceId, ...fields }]
      : [];
  });
const listNames = async (e: SyncEngine) => (await all(e, 'list')).map((l) => l.name as string);
/** The live routines: name, the list's name (null: the user's own), its check-ins of the day */
async function routines(e: SyncEngine) {
  const lists = new Map((await all(e, 'list')).map((l) => [l.id, l.name]));
  const found = [];
  for (const h of await all(e, 'habit')) {
    const is = (await habitOf(e, h.id))!;
    found.push({
      name: h.name as string,
      list: h.space === FAKE_USER_ID ? null : (lists.get(h.space) ?? 'no list'),
      count: is.data.checkins[DAY]?.count ?? 0,
      order: is.order,
      category: is.category ?? null,
    });
  }
  return found;
}

/** Storage that refuses one write, the `refuse`th from now (a full disk), and takes the others */
class Refusing extends MemoryStorage {
  refuse = -1;
  private write<T>(done: () => Promise<T>): Promise<T> {
    return this.refuse-- === 0 ? Promise.reject(new Error('refused')) : done();
  }
  override modify(...args: Parameters<MemoryStorage['modify']>) {
    return this.write(() => super.modify(...args));
  }
  override remove(...args: Parameters<MemoryStorage['remove']>) {
    return this.write(() => super.remove(...args));
  }
  override removeUnchanged(...args: Parameters<MemoryStorage['removeUnchanged']>) {
    return this.write(() => super.removeUnchanged(...args));
  }
  override setMeta(...args: Parameters<MemoryStorage['setMeta']>) {
    return this.write(() => super.setMeta(...args));
  }
  override updateMeta(...args: Parameters<MemoryStorage['updateMeta']>) {
    return this.write(() => super.updateMeta(...args));
  }
}

/** The app closed after 0, 1, 2, … writes of `act`, until it gets through: what each left */
async function closedAt<T>(
  act: (engine: SyncEngine, s: SetUp) => Promise<unknown>,
  check: (engine: SyncEngine) => Promise<T>,
) {
  const seen: T[] = [];
  for (let left = 0; left < 40; left++) {
    const storage = new Cut();
    const s = await setUp(storage);
    storage.left = left;
    const cut = await cutOff(storage, act(s.a, s));
    const again = await s.device(storage);
    await s.settle(again, s.b);
    const now = await check(again);
    expect(await check(s.b)).toEqual(now);
    seen.push(now);
    if (!cut) return seen;
  }
  throw new Error('never got through');
}

describe('moving a routine', () => {
  it('offline, to where it was dropped: its check-ins come along, the other device gets it all', async () => {
    const { a, b, home, read, settle } = await setUp();
    const morning = await addHabitCategory(a, 'Morning');
    const there = await moveHabit(a, read, home, 'each', { order: 'b7', category: morning });
    const moved = [{ name: 'Read', list: 'Home', count: 2, order: 'b7', category: morning }];
    expect(await routines(a)).toEqual(moved);
    await settle(a, b);
    expect(await routines(b)).toEqual(moved);
    // Dropped among those of its list, or only another way of counting: it stays the same one.
    expect(await moveHabit(a, there, home, 'together', { order: 'b8', category: null })).toBe(
      there,
    );
    expect(await routines(a)).toEqual([{ ...moved[0], order: 'b8', category: null }]);
    expect(await habitOf(a, there)).toMatchObject({ mode: 'together' });
  });

  it('back out again: as it was', async () => {
    const { a, b, home, read, settle } = await setUp();
    const before = await routines(a);
    const there = await moveHabit(a, read, home);
    await settle(a, b);
    await moveHabit(b, there, null);
    await settle(b, a);
    for (const e of [a, b]) expect(await routines(e)).toEqual(before);
  });

  it('the app closed in the middle: once, in one of the two places, with its check-ins', async () => {
    const seen = await closedAt(
      (e, s) => moveHabit(e, s.read, s.home, 'together', { order: 'b7', category: null }),
      routines,
    );
    const was = { name: 'Read', list: null, count: 2, order: 'a0', category: null };
    const is = { ...was, list: 'Home', order: 'b7' };
    expect(seen.at(-1)).toEqual([is]);
    for (const now of seen) expect([[was], [is]]).toContainEqual(now);
  });

  it('two devices at once, into two lists: nothing is lost, and it is the same on both', async () => {
    const { a, b, home, read, settle } = await setUp();
    const gym = await createList(b, { name: 'Gym', order: 'a2' });
    await moveHabit(a, read, home);
    await moveHabit(b, read, gym);
    await settle(a, b, a);
    const now = await routines(a);
    expect(now.length).toBeGreaterThan(0);
    // Wherever it is, its check-ins are with it, and it's in one of the lists it was moved to.
    for (const r of now) {
      expect(r).toMatchObject({ name: 'Read', count: 2 });
      expect(['Home', 'Gym']).toContain(r.list);
    }
    const sorted = (l: typeof now) => l.map((r) => JSON.stringify(r)).sort();
    expect(sorted(await routines(b))).toEqual(sorted(now));
  });

  it('checked in on another device meanwhile: that counts where it is now', async () => {
    const { a, b, home, read, settle } = await setUp();
    await moveHabit(a, read, home);
    await setCheckin(b, read, DAY, { count: 3 });
    await settle(a, b, a);
    for (const e of [a, b]) expect(await routines(e)).toMatchObject([{ list: 'Home', count: 3 }]);
  });

  it('refuses a list that takes none, and leaves the routine where it was', async () => {
    const { server, a, home, read, settle } = await setUp();
    const before = await routines(a);
    const at = '2025-11-02T08:00:00.000Z';
    const list = (more: object) => createList(a, { name: 'No', order: 'a3', ...more });
    const readOnly = await list({});
    await settle(a);
    server.roles.set(readOnly, 'viewer');
    await settle(a);
    const trashed = await list({});
    await updateList(a, trashed, { deletedAt: at });
    const archived = await list({});
    await updateList(a, archived, { archivedAt: at });
    const area = await createArea(a, { name: 'Area', order: 'a4' });
    const inbox = await list({ inbox: true });
    const refused = [readOnly, trashed, archived, area, inbox, 'gone'];
    for (const id of refused) await expect(moveHabit(a, read, id), id).rejects.toThrow('No list');
    // (Also once a sync has noted which list is the Inbox.)
    await settle(a);
    for (const id of refused) await expect(moveHabit(a, read, id), id).rejects.toThrow('No list');
    expect(await routines(a)).toEqual(before);
    // (One made for a routine will do: Share offers the people it's shared with.)
    const { list: floss } = await ownList(a, 'Floss');
    await moveHabit(a, read, floss);
    // One it's in already, archived since: only how it counts there changes.
    const there = await moveHabit(a, read, home, 'each');
    await updateList(a, home, { archivedAt: at });
    expect(await moveHabit(a, there, home, 'together')).toBe(there);
  });
});

describe('the list made for a routine', () => {
  it('goes to the trash with the move that leaves it empty, on both devices', async () => {
    const { a, b, settle } = await setUp();
    const { id } = await ownList(a, 'Floss');
    await moveHabit(a, id, null);
    await settle(a, b);
    for (const e of [a, b]) {
      expect(await listNames(e)).toEqual(['Home']);
      expect((await routines(e)).map((r) => [r.name, r.list]).sort()).toEqual([
        ['Floss', null],
        ['Read', null],
      ]);
    }
  });

  it('stays while another routine is in it, an archived one too, or on its way into it', async () => {
    const { a, read } = await setUp();
    const { list, id } = await ownList(a, 'Floss');
    // (Just saved, and not on the screen yet)
    const other = await moveHabit(a, read, list);
    const floss = await moveHabit(a, id, null);
    expect(await listNames(a)).toContain('Floss');
    await moveHabit(a, floss, list);
    await updateHabit(a, other, { archivedAt: '2025-11-02T08:00:00.000Z' });
    const out = await moveHabit(a, floss, null);
    expect(await listNames(a)).toContain('Floss');
    await updateHabit(a, other, { archivedAt: null });
    const asked: string[] = [];
    await moveHabit(a, other, null, 'together', undefined, (l) => asked.push(l) > 0);
    expect(asked).toEqual([list]);
    expect(await listNames(a)).toContain('Floss');
    expect(await routines(a)).toContainEqual(
      expect.objectContaining({ name: 'Floss', list: null }),
    );
    expect(await habitOf(a, out)).not.toBeNull();
  });

  it('stays while a task is in it, until that one is deleted', async () => {
    const { a, home } = await setUp();
    const { list, id } = await ownList(a, 'Floss');
    const task = await createItem(a, list, { title: 'Buy floss', order: 'a1' });
    const out = await moveHabit(a, id, home);
    expect(await listNames(a)).toContain('Floss');
    const back = await moveHabit(a, out, list);
    await updateItem(a, task, { deletedAt: '2025-11-02T08:00:00.000Z' });
    await moveHabit(a, back, home);
    expect(await listNames(a)).not.toContain('Floss');
  });

  it("stays when it's someone else's; and a list of the user's always does", async () => {
    const { server, a, home, read, settle } = await setUp();
    const { list, id } = await ownList(a, 'Walk');
    await settle(a);
    server.roles.set(list, 'editor');
    await settle(a);
    await moveHabit(a, id, null);
    await moveHabit(a, await moveHabit(a, read, home), null);
    expect((await listNames(a)).sort()).toEqual(['Home', 'Walk']);
  });

  it('is made last, named after it, with it in it', async () => {
    const { a, b, read, settle } = await setUp();
    const [list, id] = await moveHabitToOwnList(a, read, 'Read', 'each');
    await settle(a, b);
    for (const e of [a, b]) {
      const made = (await all(e, 'list')).find((l) => l.id === list)!;
      expect(made).toMatchObject({ name: 'Read', forRoutine: true });
      expect((made as unknown as { order: string }).order > 'a1').toBe(true);
      expect(await routines(e)).toMatchObject([{ list: 'Read', count: 2 }]);
      expect(await habitOf(e, id)).toMatchObject({ mode: 'each', listId: list });
    }
  });

  it('goes again when the routine is gone for good', async () => {
    const { a } = await setUp();
    await expect(moveHabitToOwnList(a, 'gone', 'Gone', 'each')).rejects.toThrow('No habit');
    expect(await listNames(a)).toEqual(['Home']);
  });

  it('a write that fails once: the routine is never in the trash with its list', async () => {
    let failed = 0;
    for (let nth = 0; ; nth++) {
      expect(nth).toBeLessThan(40);
      const storage = new Refusing();
      const { a, b, read, device, settle } = await setUp(storage);
      storage.refuse = nth;
      const done = await moveHabitToOwnList(a, read, 'Own', 'each').then(
        () => true,
        () => false,
      );
      const through = storage.refuse >= 0;
      storage.refuse = -1;
      expect((await routines(a)).length).toBeGreaterThan(0);
      if (done) expect(await routines(a)).toMatchObject([{ list: 'Own', count: 2 }]);
      else failed++;
      const again = await device(storage);
      await settle(again, b);
      const now = await routines(again);
      expect(now, `write ${nth}`).toMatchObject([{ name: 'Read', count: 2 }]);
      expect([null, 'Own']).toContain(now[0]!.list);
      expect(await routines(b)).toEqual(now);
      if (through) break;
    }
    expect(failed).toBeGreaterThan(5);
  });

  it('the app closed in the middle of making it: the routine is there once', async () => {
    const seen = await closedAt((e, s) => moveHabitToOwnList(e, s.read, 'Own', 'each'), routines);
    expect(seen.at(-1)).toMatchObject([{ list: 'Own', count: 2 }]);
    for (const now of seen) {
      expect(now).toMatchObject([{ name: 'Read', count: 2 }]);
      expect([null, 'Own']).toContain(now[0]!.list);
    }
  });
});

describe("a routine's description", () => {
  const text = async (e: SyncEngine, id: string) =>
    (await all(e, 'habit'))
      .map((h) => h as { id: string; description?: string })
      .find((h) => h.id === id)!.description ?? '';

  it('is one line, and keeps what came into it since from another device', async () => {
    const { a, b, read, settle } = await setUp();
    await describeHabit(a, read, ' Before bed\r\n ten\tpages ');
    expect(await text(a, read)).toBe('Before bed ten pages');
    await settle(a, b);
    await describeHabit(a, read, 'Before bed ten pages, no phone', 'Before bed ten pages');
    await settle(a, b);
    // (Typed on the other device over the text its field was opened with.)
    await describeHabit(b, read, 'Always before bed ten pages', 'Before bed ten pages');
    await settle(b, a);
    // (Both changed the one line: what each wrote is kept, the older first.)
    for (const e of [a, b])
      expect(await text(e, read)).toBe(
        'Before bed ten pages, no phone\nAlways before bed ten pages',
      );
  });

  it('writes nothing when it says that already', async () => {
    const { a, read } = await setUp();
    await describeHabit(a, read, 'Before bed');
    const stored = await a.storage.get(read);
    await describeHabit(a, read, 'Before bed\n', 'Before');
    await describeHabit(a, read, 'Old text', ' Old text ');
    expect(await a.storage.get(read)).toEqual(stored);
  });

  it('of one moved a moment ago reaches it where it is', async () => {
    const { a, home, read } = await setUp();
    const there = await moveHabit(a, read, home);
    await describeHabit(a, read, 'Before bed', '');
    expect(await text(a, there)).toBe('Before bed');
  });
});

describe('the categories of routines', () => {
  const names = async (e: SyncEngine) =>
    (await all(e, 'habitCategory'))
      .map((c) => c as unknown as { id: string; name: string; order: string })
      .sort((x, y) => (x.order < y.order || (x.order === y.order && x.id < y.id) ? -1 : 1))
      .map((c) => c.name);
  async function withThree(storage?: MemoryStorage) {
    const s = await setUp(storage);
    const ids = [];
    for (const name of ['Morning', 'Noon', 'Evening']) ids.push(await addHabitCategory(s.a, name));
    await s.settle(s.a, s.b);
    return { ...s, ids: ids as [string, string, string] };
  }

  it('a new one goes after the others, also one another device added meanwhile', async () => {
    const { a, b, settle } = await withThree();
    expect(await names(a)).toEqual(['Morning', 'Noon', 'Evening']);
    await addHabitCategory(b, 'Night');
    await settle(b, a);
    await addHabitCategory(a, 'Weekend');
    await settle(a, b);
    for (const e of [a, b])
      expect(await names(e)).toEqual(['Morning', 'Noon', 'Evening', 'Night', 'Weekend']);
  });

  it('moves past the next one shown, up and down', async () => {
    const { a, b, ids, settle } = await withThree();
    const [morning, noon, evening] = ids;
    await placeHabitCategory(a, ids, evening, 1);
    expect(await names(a)).toEqual(['Morning', 'Evening', 'Noon']);
    await placeHabitCategory(a, [morning, evening, noon], morning, 1);
    expect(await names(a)).toEqual(['Evening', 'Morning', 'Noon']);
    // Morning hidden: Noon goes up past Evening.
    await placeHabitCategory(a, [evening, noon], noon, 0);
    expect(await names(a)).toEqual(['Noon', 'Evening', 'Morning']);
    // Dropped (the page sends the others, and its place among them): Morning on top.
    await placeHabitCategory(a, [noon, evening], morning, 0);
    expect(await names(a)).toEqual(['Morning', 'Noon', 'Evening']);
    await placeHabitCategory(a, [noon, evening], morning, 2);
    await settle(a, b);
    expect(await names(b)).toEqual(['Noon', 'Evening', 'Morning']);
  });

  it('two devices at once: the same order on both; two of one order can still be told apart', async () => {
    const { a, b, ids, settle } = await withThree();
    const [morning, noon, evening] = ids;
    await placeHabitCategory(a, ids, evening, 0);
    await placeHabitCategory(b, ids, noon, 0);
    await settle(a, b, a);
    const now = await names(a);
    expect(now.at(-1)).toBe('Morning');
    expect(await names(b)).toEqual(now);
    const shown = now[0] === 'Noon' ? [noon, evening, morning] : [evening, noon, morning];
    await placeHabitCategory(a, shown, morning, 1);
    expect(await names(a)).toEqual([now[0], 'Morning', now[1]]);
  });

  it('is renamed; an emptied or unchanged name writes nothing', async () => {
    const { a, b, ids, settle } = await withThree();
    await renameHabitCategory(a, ids[0], '  Early ');
    const stored = await a.storage.get(ids[0]);
    await renameHabitCategory(a, ids[0], '  ');
    await renameHabitCategory(a, ids[0], ' Early');
    expect(await a.storage.get(ids[0])).toEqual(stored);
    await settle(a, b);
    expect(await names(b)).toEqual(['Early', 'Noon', 'Evening']);
  });

  it('is deleted and brought back by Undo, renamed on another device meanwhile; its routines keep it', async () => {
    const { a, b, read, ids, settle } = await withThree();
    await updateHabit(a, read, { category: ids[1] });
    await setHabitCategoryGone(a, ids[1], true);
    expect(await names(a)).toEqual(['Morning', 'Evening']);
    await renameHabitCategory(b, ids[1], 'Lunch');
    await setHabitCategoryGone(a, ids[1], false);
    await settle(a, b, a);
    for (const e of [a, b]) {
      expect(await names(e)).toEqual(['Morning', 'Lunch', 'Evening']);
      expect((await habitOf(e, read))!.category).toBe(ids[1]);
    }
  });

  it('beside an older app, which writes the order it worked out itself: the same on both', async () => {
    const { a, b, ids, settle } = await withThree();
    const [morning, , evening] = ids;
    // (An older app's own writes of a category: `updateFields` of the record.)
    const older = async (order: string) => {
      const { spaceId, keyId } = (await b.storage.get(evening))!;
      await b.write({ id: evening, spaceId, keyId }, (p) => {
        const ts = { ...p!.ts, order: b.now() };
        return { ...p!, fields: { ...p!.fields, order }, ts } as typeof p & object;
      });
    };
    await placeHabitCategory(a, ids, morning, 2);
    await older('Zz');
    await settle(a, b, a);
    for (const e of [a, b]) expect(await names(e)).toEqual(['Evening', 'Noon', 'Morning']);
  });
});
