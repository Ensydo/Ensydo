import { describe, expect, it } from 'vitest';
import { generateKey, habitLogRecordId, habitPrefsRecordId } from '@ensydo/kernel';
import {
  checkInOnce,
  createHabit,
  createHabitCategory,
  createList,
  foldOldHabits,
  habitOf,
  joinHabit,
  moveHabit,
  setCheckin,
  setHabitDay,
  updateHabit,
} from '@ensydo/kernel';
import { PAYLOAD_SCHEMA } from '@ensydo/kernel';
import type { HabitPayload } from '../src/types/schema';
import { SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { Transport } from '../src/types/sync/transport';
import { project, ViewBuilder } from '@ensydo/kernel';
import { resolveHabits } from '@ensydo/kernel';

const me = '00000000-0000-4000-8000-000000000001';
const anna = '00000000-0000-4000-8000-000000000002';

const offline: Transport = {
  pull: () => Promise.reject(new TypeError('offline')),
  push: () => Promise.reject(new TypeError('offline')),
};

async function setup() {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: me,
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Home', order: 'a0' });
  return { engine, list };
}

/** Anna's check-ins on a habit, as her device would write them into the list (or `into`). */
async function annaChecksIn(
  engine: SyncEngine,
  habit: string,
  date: string,
  count: number,
  into?: string,
) {
  const record = await engine.storage.get(habit);
  const spaceId = into ?? record!.spaceId;
  const keyId = (await engine.currentKeyId(spaceId))!;
  const t = engine.now();
  await engine.write(
    {
      spaceId,
      id: await habitLogRecordId(
        (await engine.spaceIdKey(spaceId, { create: true }))!,
        habit,
        anna,
        Number(date.slice(0, 4)),
      ),
      keyId,
    },
    () => ({
      type: 'habitLog',
      schema: PAYLOAD_SCHEMA,
      t,
      fields: { habit, user: anna, year: 2026, days: { [date]: { t, fields: { count } } } },
    }),
  );
}

const view = async (engine: SyncEngine) =>
  project(await engine.storage.all(), { me: () => me }).habits;

describe('shared habits', () => {
  it('a personal habit keeps its check-ins and the user’s parts apart from the habit', async () => {
    const { engine } = await setup();
    const id = await createHabit(engine, {
      name: 'Read',
      order: 'a0',
      startDate: '2026-10-01',
      reminders: ['08:00'],
    });
    await setCheckin(engine, id, '2026-10-27', { count: 1 });
    await setCheckin(engine, id, '2027-01-02', { count: 1 });
    const types = (await engine.storage.all()).map((r) => r.payload?.type).sort();
    expect(types.filter((t) => t?.startsWith('habit'))).toEqual([
      'habit',
      'habitLog',
      'habitLog',
      'habitPrefs',
    ]);
    const habit = (await engine.storage.get(id))?.payload as HabitPayload;
    expect(habit.fields.reminders).toBeUndefined();
    expect(habit.fields.checkins).toBeUndefined();
    const [h] = await view(engine);
    expect(h).toMatchObject({ listId: null, reminders: ['08:00'], takesPart: true });
    expect(Object.keys(h!.data.checkins)).toEqual(['2026-10-27', '2027-01-02']);
  });

  it('moves check-ins and personal parts of habits from before into habitLog and habitPrefs', async () => {
    const { engine } = await setup();
    const id = 'old-habit';
    const t = engine.now();
    // As written by a client from before habitLog and habitPrefs.
    await engine.write({ spaceId: me, id, keyId: 'master' }, () => ({
      type: 'habit',
      schema: PAYLOAD_SCHEMA,
      t,
      fields: {
        name: 'Stretch',
        goal: { per: 'day', count: 2 },
        order: 'a0',
        startDate: '2026-01-01',
        reminders: ['07:00'],
        category: 'c1',
        checkins: {
          '2025-12-31': { t, fields: { skipped: true } },
          '2026-10-20': { t, fields: { count: 2 } },
          '2026-10-21': { t, fields: { count: 1 } },
        },
      },
    }));
    // The habit record's own copies aren't read anymore.
    let [h] = await view(engine);
    expect(h?.reminders).toEqual([]);
    expect(h?.data.checkins).toEqual({});
    // From the records the caller has open, not every record of the space read again (MGrNUS0B).
    const records = await engine.storage.all();
    const bySpace = engine.storage.bySpace.bind(engine.storage);
    let reads = 0;
    engine.storage.bySpace = (s) => (reads++, bySpace(s));
    expect(await foldOldHabits(engine, records)).toBe(true);
    expect(reads).toBe(0);
    [h] = await view(engine);
    expect(h?.reminders).toEqual(['07:00']);
    const prefs = (await engine.storage.get(await habitPrefsRecordId(engine, id)))?.payload;
    expect(prefs?.type === 'habitPrefs' && prefs.fields).toMatchObject({ category: 'c1' });
    expect(h?.data.checkins).toEqual({
      '2025-12-31': { count: 0, skipped: true },
      '2026-10-20': { count: 2, skipped: false },
      '2026-10-21': { count: 1, skipped: false },
    });
    // One log per year, the days with their own times; done once.
    const log = (
      await engine.storage.get(await habitLogRecordId(await engine.idKey(), id, me, 2025))
    )?.payload;
    expect(log?.type === 'habitLog' && log.fields.days).toEqual({
      '2025-12-31': { t, fields: { skipped: true } },
    });
    expect(await foldOldHabits(engine)).toBe(false);
    // New edits go to the log and habitPrefs and win; folding again doesn't undo them.
    await setCheckin(engine, id, '2026-10-21', { count: 2 });
    await setCheckin(engine, id, '2026-10-20', { count: 0 });
    await updateHabit(engine, id, { reminders: ['09:00'] });
    expect(await foldOldHabits(engine)).toBe(false);
    [h] = await view(engine);
    expect(h?.reminders).toEqual(['09:00']);
    expect(h?.data.checkins).toEqual({
      '2025-12-31': { count: 0, skipped: true },
      '2026-10-21': { count: 2, skipped: false },
    });
    // The old values stay in the habit record, unread.
    const old = (await engine.storage.get(id))?.payload as HabitPayload;
    expect(Object.keys(old.fields.checkins ?? {})).toHaveLength(3);
    // Moving it into a list takes the track along.
    const { list } = { list: await createList(engine, { name: 'Home', order: 'a1' }) };
    const moved = await moveHabit(engine, id, list);
    expect(await engine.storage.get(id)).toBeUndefined();
    const m = await habitOf(engine, moved);
    expect(m?.data.checkins['2026-10-21']).toEqual({ count: 2, skipped: false });
    expect(m?.reminders).toEqual(['09:00']);
  });

  it('moving keeps the user’s own category, into a list and back out (2026-12-04)', async () => {
    const { engine, list } = await setup();
    const teeth = await createHabitCategory(engine, { name: 'Teeth', order: 'a0' });
    const own = await createHabit(engine, {
      name: 'Floss',
      order: 'a0',
      startDate: '2026-10-01',
      category: teeth,
    });
    const shared = await moveHabit(engine, own, list);
    expect((await habitOf(engine, shared))?.category).toBe(teeth);
    const back = await moveHabit(engine, shared, null);
    expect((await habitOf(engine, back))?.category).toBe(teeth);
  });

  it('a habit says who made it, and a move keeps its maker (2026-12-04)', async () => {
    const { engine, list } = await setup();
    const own = await createHabit(engine, { name: 'Floss', order: 'a0', startDate: '2026-10-01' });
    expect((await habitOf(engine, own))?.fields.createdBy).toBe(me);
    const annas = await createHabit(
      engine,
      { name: 'Walk', order: 'a1', startDate: '2026-10-01', createdBy: anna },
      list,
    );
    const moved = await moveHabit(engine, annas, null);
    expect((await habitOf(engine, moved))?.fields.createdBy).toBe(anna);
    const view = project(await engine.storage.all(), { me: () => me });
    expect(view.habits.find((h) => h.id === moved)?.createdBy).toBe(anna);
  });

  it('folding keeps newer values of habitPrefs and the log, and leaves new habits alone', async () => {
    const { engine } = await setup();
    const fresh = await createHabit(engine, { name: 'Read', order: 'a1', startDate: '2026-10-01' });
    await setCheckin(engine, fresh, '2026-10-27', { count: 1 });
    expect(await foldOldHabits(engine)).toBe(false);
    const id = 'old-habit';
    const t = engine.now();
    await engine.write({ spaceId: me, id, keyId: 'master' }, () => ({
      type: 'habit',
      schema: PAYLOAD_SCHEMA,
      t,
      fields: {
        name: 'Stretch',
        goal: { per: 'day', count: 1 },
        order: 'a0',
        startDate: '2026-01-01',
        reminders: ['07:00'],
        archivedAt: null,
        checkins: {
          '2026-10-19': { t, fields: { count: 1 } },
          '2026-10-20': { t, fields: { count: 1 } },
        },
      },
    }));
    // A newer client changed these already (after `t`).
    await updateHabit(engine, id, { reminders: ['08:00'] });
    await setCheckin(engine, id, '2026-10-20', { count: 0, skipped: true });
    expect(await foldOldHabits(engine)).toBe(true);
    const [h] = (await view(engine)).filter((x) => x.id === id);
    expect(h?.reminders).toEqual(['08:00']);
    expect(h?.archivedAt).toBeNull();
    // The old day only the habit had joins them.
    expect(h?.data.checkins).toEqual({
      '2026-10-19': { count: 1, skipped: false },
      '2026-10-20': { count: 0, skipped: true },
    });
    expect(await foldOldHabits(engine)).toBe(false);
  });

  it('Together: everyone’s check-ins add up, and the user checks in their own', async () => {
    const { engine, list } = await setup();
    const own = await createHabit(engine, {
      name: 'Walk Bruno',
      order: 'a0',
      startDate: '2026-10-01',
      goal: { per: 'day', count: 2 },
    });
    await setCheckin(engine, own, '2026-10-27', { count: 1 });
    const id = await moveHabit(engine, own, list, 'together');
    expect(await engine.storage.get(own)).toBeUndefined();
    expect((await engine.storage.get(id))?.spaceId).toBe(list);
    await annaChecksIn(engine, id, '2026-10-28', 1);
    expect(await checkInOnce(engine, id, '2026-10-28')).toBe(true);
    // The day's goal (2) is met, by the two of them.
    expect(await checkInOnce(engine, id, '2026-10-28')).toBe(false);
    const [h] = await view(engine);
    expect(h).toMatchObject({ listId: list, mode: 'together', takesPart: true });
    expect(h?.data.checkins['2026-10-28']).toEqual({ count: 2, skipped: false });
    expect(h?.byPerson[me]?.['2026-10-27']?.count).toBe(1);
    expect(h?.byPerson[anna]?.['2026-10-28']?.count).toBe(1);
  });

  it('Together: a day one of them skips is skipped for all, and what the others did is kept', async () => {
    const { engine, list } = await setup();
    const day = '2026-10-28';
    const own = await createHabit(engine, {
      name: 'Walk Bruno',
      order: 'a0',
      startDate: '2026-10-01',
      goal: { per: 'day', count: 2 },
    });
    const id = await moveHabit(engine, own, list, 'together');
    await annaChecksIn(engine, id, day, 1);
    await setCheckin(engine, id, day, { skipped: true });
    expect((await view(engine))[0]?.data.checkins[day]).toEqual({ count: 1, skipped: true });
  });

  it('a chore Anna did is done for everyone, even with Each of us set', async () => {
    const { engine, list } = await setup();
    const day = '2026-10-28';
    const own = await createHabit(engine, {
      name: 'Bins out',
      kind: 'chore',
      order: 'a0',
      startDate: '2026-10-01',
    });
    const id = await moveHabit(engine, own, list, 'each');
    await annaChecksIn(engine, id, day, 1);
    const [h] = await view(engine);
    expect(h).toMatchObject({ mode: 'together', takesPart: true });
    expect(h?.data.checkins[day]).toEqual({ count: 1, skipped: false });
  });

  it('Together: setting a day’s count changes the user’s part, never someone else’s', async () => {
    const { engine, list } = await setup();
    const day = '2026-10-28';
    const own = await createHabit(engine, {
      name: 'Walk Bruno',
      order: 'a0',
      startDate: '2026-10-01',
      goal: { per: 'day', count: 5 },
    });
    const id = await moveHabit(engine, own, list, 'together');
    await annaChecksIn(engine, id, day, 2);
    /** The day set to `count` for everyone: the new total, the user's part and Anna's. */
    const set = async (count: number) => {
      await setHabitDay(engine, (await view(engine))[0]!, day, { count });
      const [h] = await view(engine);
      return [h?.data, { checkins: h?.byPerson[me] }, { checkins: h?.byPerson[anna] }].map(
        (d) => d?.checkins?.[day]?.count ?? 0,
      );
    };
    expect(await set(3)).toEqual([3, 1, 2]);
    expect(await set(5)).toEqual([5, 3, 2]);
    expect(await set(4)).toEqual([4, 2, 2]);
    // Not below what Anna did.
    expect(await set(0)).toEqual([2, 0, 2]);
  });

  it('a habit in a list the user only watches is shown, not done (6p0xZrPZ)', async () => {
    const { engine, list } = await setup();
    const own = await createHabit(engine, { name: 'Run', order: 'a0', startDate: '2026-10-01' });
    const id = await moveHabit(engine, own, list, 'together');
    await annaChecksIn(engine, id, '2026-10-28', 1);
    let watched: ReadonlyMap<string, string | null> = new Map([[list, anna]]);
    const builder = new ViewBuilder({ me: () => me, watched: () => watched });
    const [h] = builder.update(await engine.storage.all()).habits;
    expect(h).toMatchObject({ id, takesPart: false, watching: true });
    // The track is the list's, as for those who do it.
    expect(h?.data.checkins['2026-10-28']?.count).toBe(1);
    // Made an editor: theirs to do, once the builder hears of it.
    watched = new Map();
    const [after] = builder.watchedChanged().habits;
    expect(after).toMatchObject({ id, takesPart: true });
    expect(after?.watching).toBeUndefined();
    // Each of us: a watcher sees the owner's track.
    await moveHabit(engine, id, list, 'each');
    watched = new Map([[list, anna]]);
    const [each] = builder.update(await engine.storage.all()).habits;
    expect(each).toMatchObject({ mode: 'each', takesPart: false, watching: true });
    expect(each?.data.checkins['2026-10-28']?.count).toBe(1);
  });

  it('check-ins written in another space don’t count for the habit', async () => {
    const { engine, list } = await setup();
    const id = await createHabit(
      engine,
      { name: 'Walk Bruno', order: 'a0', startDate: '2026-10-01', goal: { per: 'day', count: 2 } },
      list,
    );
    await annaChecksIn(engine, id, '2026-10-28', 1);
    // Someone in another list writes a log naming this habit.
    const other = await createList(engine, { name: 'Elsewhere', order: 'a1' });
    await annaChecksIn(engine, id, '2026-10-29', 5, other);
    const [h] = await view(engine);
    expect(Object.keys(h!.data.checkins)).toEqual(['2026-10-28']);
    const resolved = resolveHabits(await engine.storage.all(), me).get(id)!;
    expect(Object.keys(resolved.data.checkins)).toEqual(['2026-10-28']);
    expect(await checkInOnce(engine, id, '2026-10-29')).toBe(true);
  });

  it('Each of us: who joined has their own track; leaving keeps the check-ins', async () => {
    const { engine, list } = await setup();
    const id = await createHabit(
      engine,
      { name: 'Run', order: 'a0', startDate: '2026-10-01', mode: 'each' },
      list,
    );
    let [h] = await view(engine);
    expect(h).toMatchObject({ mode: 'each', joined: [me], takesPart: true });
    await setCheckin(engine, id, '2026-10-28', { count: 1 });
    await annaChecksIn(engine, id, '2026-10-28', 3);
    [h] = await view(engine);
    expect(h?.data.checkins['2026-10-28']?.count).toBe(1);
    await joinHabit(engine, id, false);
    [h] = await view(engine);
    expect(h).toMatchObject({ joined: [], takesPart: false });
    expect(h?.data.checkins['2026-10-28']?.count).toBe(1);
    await joinHabit(engine, id, true);
    [h] = await view(engine);
    expect(h?.takesPart).toBe(true);
    // Out of the list: the user's own track comes along.
    const back = await moveHabit(engine, id, null);
    const b = await habitOf(engine, back);
    expect(b?.listId).toBeNull();
    expect(b?.data.checkins['2026-10-28']?.count).toBe(1);
    expect(
      (await engine.storage.all())
        .filter((r) => r.spaceId === list && r.payload?.type.startsWith('habit'))
        .map((r) => r.payload?.type),
    ).toEqual([]);
  });

  it('one put away stays put away when it moves', async () => {
    const { engine, list } = await setup();
    const archivedAt = '2026-10-20T08:00:00.000Z';
    const own = await createHabit(engine, { name: 'Run', order: 'a0', startDate: '2026-10-01' });
    await updateHabit(engine, own, { archivedAt });
    const shared = await moveHabit(engine, own, list);
    expect((await habitOf(engine, shared))?.archivedAt).toBe(archivedAt);
    const back = await moveHabit(engine, shared, null);
    expect((await habitOf(engine, back))?.archivedAt).toBe(archivedAt);
  });

  it('switched to Each of us, whoever switched it goes on with it', async () => {
    const { engine, list } = await setup();
    const id = await createHabit(
      engine,
      { name: 'Run', order: 'a0', startDate: '2026-10-01', mode: 'together' },
      list,
    );
    await setCheckin(engine, id, '2026-10-28', { count: 1 });
    expect(await moveHabit(engine, id, list, 'each')).toBe(id);
    const [h] = await view(engine);
    expect(h).toMatchObject({ mode: 'each', joined: [me], takesPart: true });
    expect(h?.data.checkins['2026-10-28']?.count).toBe(1);
  });

  it('a habit in a list in the trash is hidden', async () => {
    const { engine, list } = await setup();
    await createHabit(engine, { name: 'Water plants', order: 'a0', startDate: '2026-10-01' }, list);
    expect(await view(engine)).toHaveLength(1);
    const { updateList } = await import('@ensydo/kernel');
    await updateList(engine, list, { deletedAt: new Date().toISOString() });
    expect(await view(engine)).toHaveLength(0);
  });
});
