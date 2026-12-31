// What the web calls for a list as a whole (archive, trash, their Undo, its place, a new area, a
// copy), cF33YnGC: the same functions as the core's `lists` Events.
import { describe, expect, it } from 'vitest';
import {
  archiveList,
  createArea,
  createItem,
  createList,
  createListFrom,
  createSection,
  duplicateList,
  generateKey,
  listContent,
  type ListFields,
  MemoryStorage,
  newArea,
  placeList,
  putBackLists,
  SyncEngine,
  trashList,
  trashLists,
  updateList,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

const EARLIER = '2029-12-01T08:00:00.000Z';

/** Two devices of one account with an area, two lists in it and one beside; `storage`: a's */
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
  // (Before `a0`, which a list placed first gets: two of one order come in that of their IDs)
  const area = await createArea(a, { name: 'Area', order: 'Zz' });
  const one = await createList(a, { name: 'One', order: 'a1' });
  const two = await createList(a, { name: 'Two', order: 'a2' });
  const beside = await createList(a, { name: 'Beside', order: 'a3' });
  // (As lists from before areas have it: in the record itself)
  for (const id of [one, two]) await updateList(a, id, { parent: area } as Partial<ListFields>);
  const settle = async (...engines: SyncEngine[]) => {
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
  };
  await settle(a, b);
  return { a, b, area, one, two, beside, device, settle };
}

/** A device's lists as they're stored, in their order: name, archived and trashed at */
async function lists(engine: SyncEngine) {
  const all = (await engine.storage.all()).flatMap((r) =>
    r.payload?.type === 'list' ? [{ id: r.id, ...r.payload.fields }] : [],
  );
  return all
    .sort((x, y) => (x.order < y.order || (x.order === y.order && x.id < y.id) ? -1 : 1))
    .map((l) => ({
      name: l.name,
      archived: l.archivedAt ?? null,
      trashed: l.deletedAt ?? null,
      kind: l.kind ?? 'list',
    }));
}
const names = async (engine: SyncEngine) => (await lists(engine)).map((l) => l.name);
const away = async (engine: SyncEngine, key: 'archived' | 'trashed') =>
  (await lists(engine)).filter((l) => l[key]).map((l) => l.name);

/** The app closed after 0, 1, 2, … writes of `act`, until it gets through: what each left */
async function closedAt(
  act: (engine: SyncEngine, s: Awaited<ReturnType<typeof setUp>>) => Promise<unknown>,
  check: (engine: SyncEngine, s: Awaited<ReturnType<typeof setUp>>) => Promise<unknown>,
) {
  const seen: unknown[] = [];
  for (let left = 0; left < 40; left++) {
    const storage = new Cut();
    const s = await setUp(storage);
    storage.left = left;
    const cut = await cutOff(storage, act(s.a, s));
    const again = await s.device(storage);
    await s.settle(again, s.b);
    const now = await check(again, s);
    expect(await check(s.b, s)).toEqual(now);
    seen.push(now);
    if (!cut) return seen;
  }
  throw new Error('never got through');
}

describe('archiving a list', () => {
  it('and taking it out again, offline; each Undo puts back what was there', async () => {
    const { a, b, beside, settle } = await setUp();
    await updateList(a, beside, { archivedAt: EARLIER });
    const before = await lists(a);
    const out = await archiveList(a, beside, false, false);
    expect(await away(a, 'archived')).toEqual([]);
    await putBackLists(a, out);
    expect(await lists(a)).toEqual(before);
    await settle(a, b);
    expect(await lists(b)).toEqual(before);
  });

  it('an area with its lists, at one moment; out of it only those that went with it', async () => {
    const { a, b, area, two, settle } = await setUp();
    await updateList(a, two, { archivedAt: EARLIER });
    await archiveList(a, area, true, true);
    const all = await lists(a);
    expect(await away(a, 'archived')).toEqual(['Area', 'One', 'Two']);
    expect(all[0]!.archived).toBe(all[1]!.archived);
    expect(all[2]!.archived).toBe(EARLIER);
    await settle(a, b);
    await archiveList(b, area, false, false);
    await settle(b, a);
    for (const d of [a, b]) expect(await away(d, 'archived')).toEqual(['Two']);
  });

  it('an area alone leaves its lists', async () => {
    const { a, area } = await setUp();
    await archiveList(a, area, true, false);
    expect(await away(a, 'archived')).toEqual(['Area']);
  });

  it('the app closed in the middle: all of them or none', async () => {
    const seen = await closedAt(
      (e, s) => archiveList(e, s.area, true, true),
      (e) => away(e, 'archived'),
    );
    expect(seen.at(-1)).toEqual(['Area', 'One', 'Two']);
    for (const now of seen) expect([[], ['Area', 'One', 'Two']]).toContainEqual(now);
  });
});

describe('moving a list to the trash', () => {
  it('with those inside, and back while another device renames one', async () => {
    const { a, b, area, one, settle } = await setUp();
    const back = await trashList(a, area, true);
    expect(back.map(([id]) => id)[0]).toBe(area);
    expect(await away(a, 'trashed')).toEqual(['Area', 'One', 'Two']);
    await settle(a, b);
    await updateList(b, one, { name: 'Uno' });
    await putBackLists(a, back);
    await settle(b, a, b);
    for (const d of [a, b]) {
      expect(await away(d, 'trashed')).toEqual([]);
      expect(await names(d)).toEqual(['Area', 'Uno', 'Two', 'Beside']);
    }
  });

  it('one alone', async () => {
    const { a, area } = await setUp();
    expect(await trashList(a, area, false)).toEqual([[area, { deletedAt: null }]]);
    expect(await away(a, 'trashed')).toEqual(['Area']);
  });

  it('the app closed in the middle of it or its Undo: all of them or none', async () => {
    const all = ['Area', 'One', 'Two'];
    const gone = await closedAt(
      (e, s) => trashList(e, s.area, true),
      (e) => away(e, 'trashed'),
    );
    expect(gone.at(-1)).toEqual(all);
    for (const now of gone) expect([[], all]).toContainEqual(now);
    const undone = await closedAt(
      async (e, s) => putBackLists(e, await trashList(e, s.area, true)),
      (e) => away(e, 'trashed'),
    );
    expect(undone.at(-1)).toEqual([]);
    for (const now of undone) expect([[], all]).toContainEqual(now);
  });

  it('both devices at once: ends the same on both', async () => {
    const { a, b, area, beside, settle } = await setUp();
    const back = await trashList(a, area, true);
    await trashLists(b, [area, beside]);
    await settle(a, b);
    for (const d of [a, b])
      expect(await away(d, 'trashed')).toEqual(['Area', 'One', 'Two', 'Beside']);
    await putBackLists(a, back);
    await settle(a, b);
    for (const d of [a, b]) expect(await away(d, 'trashed')).toEqual(['Beside']);
  });

  it('Undo with one gone for good since: the others come back, and it says so', async () => {
    const { a, area, one } = await setUp();
    const back = await trashList(a, area, true);
    await a.storage.remove([one]);
    await expect(putBackLists(a, back)).rejects.toThrow(`No list ${one}`);
    expect(await away(a, 'trashed')).toEqual([]);
  });

  it('beside an older app, which writes one list after the other: each undoes the other', async () => {
    const { a, b, area, one, two, settle } = await setUp();
    await trashList(a, area, true);
    await settle(a, b);
    for (const id of [area, one, two]) await updateList(b, id, { deletedAt: null });
    await settle(b, a);
    expect(await away(a, 'trashed')).toEqual([]);
    for (const id of [area, one, two])
      await updateList(b, id, { deletedAt: new Date().toISOString() });
    await settle(b, a);
    await putBackLists(
      a,
      [area, one, two].map((id) => [id, { deletedAt: null }]),
    );
    await settle(a, b);
    for (const d of [a, b]) expect(await away(d, 'trashed')).toEqual([]);
  });
});

describe("a list's place", () => {
  it('by the orders as stored, not as another window last showed them', async () => {
    const { a, b, one, two, beside, settle } = await setUp();
    const shown = [one, two, beside];
    // Moved by another device since: Beside is first there.
    await placeList(b, shown, beside, 0);
    await settle(b, a);
    expect(await names(a)).toEqual(['Area', 'Beside', 'One', 'Two']);
    await placeList(a, [beside, one, two], two, 1);
    expect(await names(a)).toEqual(['Area', 'Beside', 'Two', 'One']);
    await settle(a, b);
    expect(await names(b)).toEqual(await names(a));
  });

  it('one gone for good since does not count', async () => {
    const { a, one, two, beside } = await setUp();
    await a.storage.remove([one]);
    await placeList(a, [one, two, beside], beside, 1);
    expect(await names(a)).toEqual(['Area', 'Beside', 'Two']);
  });

  it('two devices at once: the same order on both', async () => {
    const { a, b, one, two, beside, settle } = await setUp();
    await placeList(a, [one, two, beside], beside, 0);
    await placeList(b, [one, two, beside], one, 2);
    await settle(a, b);
    expect(await names(b)).toEqual(await names(a));
    expect(await names(a)).toHaveLength(4);
  });
});

describe('a new area', () => {
  it('goes after the others, with its icon and colour', async () => {
    const { a } = await setUp();
    const id = await newArea(a, 'New', '🏠', 'red', 'Personal');
    const record = (await a.storage.get(id))?.payload?.fields;
    expect(record).toMatchObject({ name: 'New', icon: '🏠', color: 'red', kind: 'area' });
    expect((await lists(a)).filter((l) => l.kind === 'area').map((l) => l.name)).toEqual([
      'Area',
      'New',
    ]);
  });

  it("the user's own one first, if they have none yet", async () => {
    const { a, area } = await setUp();
    await trashLists(a, [area]);
    await newArea(a, 'New', null, undefined, 'Personal');
    const areas = (await lists(a)).filter((l) => l.kind === 'area' && !l.trashed);
    expect(areas.map((l) => l.name)).toEqual(['Personal', 'New']);
  });

  it('the app closed in the middle: an area or nothing, never a plain list', async () => {
    const seen = await closedAt(
      (e) => newArea(e, 'New', '🏠', 'red', 'Personal'),
      async (e) => (await lists(e)).filter((l) => l.name === 'New').map((l) => l.kind),
    );
    expect(seen.at(-1)).toEqual(['area']);
    for (const now of seen) expect([[], ['area']]).toContainEqual(now);
  });
});

describe('a copy of a list', () => {
  const inside = async (e: SyncEngine, name: string) => {
    const all = await e.storage.all();
    const list = all.find((r) => r.payload?.type === 'list' && r.payload.fields.name === name);
    return list
      ? all
          .filter((r) => r.spaceId === list.id && r.payload && r.payload.type !== 'log')
          .map((r) => (r.payload!.type === 'item' ? r.payload!.fields.title : r.payload!.type))
          .sort()
      : null;
  };

  it('goes right after it', async () => {
    const { a, one } = await setUp();
    await duplicateList(a, one, 'Copy');
    expect(await names(a)).toEqual(['Area', 'One', 'Copy', 'Two', 'Beside']);
  });

  it('the app closed in the middle: all of it or nothing', async () => {
    const seen = await closedAt(
      async (e, s) => {
        const section = await createSection(e, s.one, { name: 'S', order: 'a0' });
        for (const title of ['x', 'y']) await createItem(e, s.one, { title, order: 'a0', section });
        await duplicateList(e, s.one, 'Copy');
      },
      (e) => inside(e, 'Copy'),
    );
    expect(seen.at(-1)).toEqual(['list', 'section', 'x', 'y']);
    for (const now of seen) expect([null, seen.at(-1)]).toContainEqual(now);
  });

  it('from a template too', async () => {
    const from = await setUp();
    for (const title of ['x', 'y']) await createItem(from.a, from.one, { title, order: 'a0' });
    const content = await listContent(from.a, from.one);
    const seen = await closedAt(
      (e) => createListFrom(e, { name: 'Copy', order: 'a9' }, content),
      (e) => inside(e, 'Copy'),
    );
    expect(seen.at(-1)).toEqual(['list', 'x', 'y']);
    for (const now of seen) expect([null, seen.at(-1)]).toContainEqual(now);
  });
});
