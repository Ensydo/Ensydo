// 1gWBt7gI: a routine moved (a new record, the old one goes) while another change of it, asked for
// with the ID it had, was still waiting to be written: that failed with "No habit …", or wrote the
// user's parts of a routine that isn't there. It goes to the routine where it is now.
import { describe, expect, it } from 'vitest';
import {
  checkInOnce,
  createHabit,
  createList,
  generateKey,
  habitOf,
  joinHabit,
  MemoryStorage,
  moveHabit,
  setCheckin,
  setHabitDay,
  SyncEngine,
  updateHabit,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const day = '2025-11-03';

async function world() {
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
  const home = await createList(a, { name: 'Home', order: 'a0' });
  const flat = await createList(a, { name: 'Flat', order: 'a1' });
  const h = await createHabit(a, { name: 'Read', order: 'a0', startDate: '2025-11-01' }, null);
  return { a, b, home, flat, h };
}

/** The records of a type, by the space they're in. */
const all = async (e: SyncEngine, type: string) =>
  (await e.storage.all()).flatMap((r) =>
    r.payload?.type === type
      ? [{ id: r.id, space: r.spaceId, ...(r.payload.fields as Record<string, unknown>) }]
      : [],
  );

describe('a change of a routine that was moved a moment ago', () => {
  it('moves it on from where it went, also back where it was', async () => {
    const { a, home, flat, h } = await world();
    await moveHabit(a, h, home);
    const there = await moveHabit(a, h, flat);
    expect(await all(a, 'habit')).toMatchObject([{ id: there, space: flat }]);
    const back = await moveHabit(a, h, null);
    expect(await all(a, 'habit')).toMatchObject([{ id: back, space: FAKE_USER_ID }]);
  });

  it('is kept: its name, its place, its check-ins and whether the user joins', async () => {
    const { a, home, h } = await world();
    const before = (await habitOf(a, h))!;
    const there = await moveHabit(a, h, home, 'each');
    await updateHabit(a, h, { name: 'Read more', order: 'b0' });
    await setCheckin(a, h, day, { count: 1 });
    await setHabitDay(a, before, '2025-11-04', { count: 2 });
    expect(await checkInOnce(a, h, '2025-11-05')).toBe(true);
    await joinHabit(a, h, false);
    expect(await habitOf(a, h)).toBeNull();
    expect(await all(a, 'habit')).toMatchObject([{ id: there, name: 'Read more' }]);
    expect(await habitOf(a, there)).toMatchObject({ order: 'b0' });
    const logs = await all(a, 'habitLog');
    expect(logs).toMatchObject([
      {
        habit: there,
        space: home,
        days: {
          [day]: { fields: { count: 1 } },
          '2025-11-04': { fields: { count: 2 } },
          '2025-11-05': { fields: { count: 1 } },
        },
      },
    ]);
    // Nothing is left of the user's parts of the old one.
    expect(await all(a, 'habitPrefs')).toMatchObject([{ habit: there }]);
    const joined = (await a.storage.get(there))!.payload as {
      fields: { joined: Record<string, { fields: { on: boolean } }> };
    };
    expect(joined.fields.joined[FAKE_USER_ID]!.fields.on).toBe(false);
  });

  it('reaches it when another of the user’s devices moved it', async () => {
    const { a, b, home, h } = await world();
    await a.sync();
    await b.sync();
    const there = await moveHabit(b, h, home);
    await b.sync();
    await a.sync();
    await updateHabit(a, h, { name: 'Read more' });
    expect(await all(a, 'habit')).toMatchObject([{ id: there, name: 'Read more' }]);
  });

  it('fails for one that is nowhere', async () => {
    const { a, home } = await world();
    await expect(moveHabit(a, 'gone', home)).rejects.toThrow('No habit gone');
    await expect(setCheckin(a, 'gone', day, { count: 1 })).rejects.toThrow('No habit gone');
  });
});
