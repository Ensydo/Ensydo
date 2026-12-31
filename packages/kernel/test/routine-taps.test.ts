/**
 * What a tap on a routine writes (`tapPlan`, `dayTap`, `cycleDay`), stored and synced: the web and
 * the native apps take it from the same rules (`routine_taps.rs`), so each tap here is the plan's
 * change written with `setHabitDay`, as the apps do.
 */
import { describe, expect, it } from 'vitest';
import {
  createHabit,
  createList,
  cycleDay,
  dayAsItWas,
  dayTap,
  generateKey,
  habitOf,
  MemoryStorage,
  setCheckin,
  setHabitDay,
  SyncEngine,
  tapPlan,
  turnAfter,
} from '@ensydo/kernel';
import { FAKE_USER_ID as me, FakeServer } from '../../test-support/src/fake-server';

const sam = '00000000-0000-4000-8000-0000000000a2';
const day = '2026-11-20';
const people = [me, sam];

async function world() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const open = (storage = new MemoryStorage()) =>
    SyncEngine.create({ storage, transport: server.transport(), userId: me, masterKey });
  const a = await open();
  const list = await createList(a, { name: 'Home', order: 'a0' });
  return { a, open, list };
}

const plain = { name: 'Read', order: 'a0', startDate: '2026-11-01' };
const chore = {
  ...plain,
  name: 'Hoover',
  kind: 'chore' as const,
  often: { type: 'every' as const, n: 1, unit: 'week' as const, from: 'done' as const },
  who: { mode: 'turns' as const, members: people },
};

/** Taps the ring as the apps do: the plan's change, on the day as it's shown */
async function tap(e: SyncEngine, id: string) {
  const h = (await habitOf(e, id))!;
  const plan = tapPlan(h, day, me, h.listId ? people : undefined);
  if ('write' in plan) await setHabitDay(e, h, day, plan.write);
  return plan;
}
const dayIn = async (e: SyncEngine, id: string) =>
  (await habitOf(e, id))!.data.checkins[day] ?? { count: 0, skipped: false };

describe('a tap on a routine', () => {
  it('is stored offline, there after a reload, and on the other device once', async () => {
    const { a, open } = await world();
    const id = await createHabit(a, plain);
    await a.sync();
    const b = await open();
    await b.sync();
    // Offline from here: nothing syncs.
    expect(await tap(a, id)).toEqual({ write: { count: 1, skipped: false }, toast: false });
    const reloaded = await open(a.storage as MemoryStorage);
    expect(await dayIn(reloaded, id)).toMatchObject({ count: 1 });
    // The other device ticked it too: done once, not twice.
    await tap(b, id);
    for (const e of [reloaded, b, reloaded, b]) await e.sync();
    for (const e of [reloaded, b]) expect(await dayIn(e, id)).toMatchObject({ count: 1 });
  });

  it('adds a step of its amount each, and starts over once the goal is reached', async () => {
    const { a } = await world();
    const amount = { unit: 'pages', target: 20, step: 10 };
    const id = await createHabit(a, { ...plain, amount });
    const counts = [];
    for (let i = 0; i < 3; i++) {
      await tap(a, id);
      counts.push((await dayIn(a, id)).count);
    }
    expect(counts).toEqual([10, 20, 0]);
    expect(dayTap((await habitOf(a, id))!, day)).toBe('edit');
  });

  it('of an Avoid routine asks first and writes nothing', async () => {
    const { a } = await world();
    const id = await createHabit(a, { ...plain, kind: 'avoid' });
    expect(await tap(a, id)).toEqual({ ask: 'slip' });
    expect(await dayIn(a, id)).toMatchObject({ count: 0 });
  });

  it('on a day of the history: done, skipped, nothing', async () => {
    const { a } = await world();
    const id = await createHabit(a, plain);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      const h = (await habitOf(a, id))!;
      const change = dayTap(h, day);
      if (change === 'edit') throw new Error('a plain routine cycles');
      expect(change).toEqual(cycleDay(h, day));
      await setHabitDay(a, h, day, change);
      const { count, skipped } = await dayIn(a, id);
      seen.push([count, skipped]);
    }
    expect(seen).toEqual([
      [1, false],
      [0, true],
      [0, false],
    ]);
  });
});

describe('a chore in a shared list', () => {
  it('on the user’s turn is done by them; its Undo puts the day back as it was', async () => {
    const { a, open, list } = await world();
    const id = await createHabit(
      a,
      { ...chore, amount: { unit: 'times', target: 2, step: 1 } },
      list,
    );
    await setCheckin(a, id, day, { count: 1, for: sam });
    const before = (await habitOf(a, id))!;
    const was = dayAsItWas(before, day, me, true);
    expect(was).toEqual({ count: 1, skipped: false, for: sam, own: 1, tapped: 2 });
    expect(await tap(a, id)).toEqual({
      write: { count: 2, skipped: false, for: null },
      toast: true,
    });
    await a.sync();
    await setHabitDay(a, (await habitOf(a, id))!, day, was);
    await a.sync();
    const b = await open();
    await b.sync();
    for (const e of [a, b])
      expect((await habitOf(e, id))!.byPerson[me]?.[day]).toEqual({
        count: 1,
        skipped: false,
        for: sam,
      });
  });

  it('its Undo takes back only the user’s own, whatever others checked in meanwhile', async () => {
    const { a, list } = await world();
    const amount = { unit: 'times' as const, target: 3, step: 1 };
    const id = await createHabit(a, { ...plain, amount }, list);
    await setCheckin(a, id, day, { count: 1 });
    // The habit as the view has it, `n` of the day being Sam's.
    const withSam = async (n: number) => {
      const h = (await habitOf(a, id))!;
      const mine = h.byPerson[me]![day]!;
      const checkins = { [day]: { ...mine, count: mine.count + n } };
      const byPerson = { ...h.byPerson, [sam]: { [day]: { count: n, skipped: false } } };
      return { ...h, byPerson, data: { ...h.data, checkins } };
    };
    const own = async () => (await habitOf(a, id))!.byPerson[me]![day]!.count;
    const before = await withSam(0);
    const was = dayAsItWas(before, day, me, true);
    await setHabitDay(a, before, day, { count: 2, skipped: false });
    expect(await own()).toBe(2);
    await setHabitDay(a, await withSam(1), day, was);
    expect(await own()).toBe(1);

    // Two taps in a row, the first not saved yet: undoing the second leaves the first.
    const h = await withSam(1);
    const tapped = { ...h, data: { ...h.data, checkins: { [day]: { count: 3, skipped: false } } } };
    expect(dayAsItWas(tapped, day, me)).toEqual({
      count: 3,
      skipped: false,
      own: 2,
      tapped: 0,
    });
  });

  it.each(['together', 'each'] as const)(
    'its Undo leaves what the user checked in on another device meanwhile (%s)',
    async (mode) => {
      const { a, open, list } = await world();
      const amount = { unit: 'times' as const, target: 5, step: 1 };
      const id = await createHabit(a, { ...plain, amount, mode }, list);
      await a.sync();
      const b = await open();
      await b.sync();
      const was = dayAsItWas((await habitOf(a, id))!, day, me, true);
      await tap(a, id);
      await a.sync();
      await b.sync();
      await tap(b, id);
      await b.sync();
      await a.sync();
      expect(await dayIn(a, id)).toMatchObject({ count: 2 });
      await setHabitDay(a, (await habitOf(a, id))!, day, was);
      await a.sync();
      await b.sync();
      for (const e of [a, b]) expect(await dayIn(e, id)).toMatchObject({ count: 1 });

      // Skipped on the other one since: it stays skipped.
      const now = dayAsItWas((await habitOf(a, id))!, day, me, true);
      await tap(a, id);
      await a.sync();
      await b.sync();
      await setCheckin(b, id, day, { skipped: true });
      await b.sync();
      await a.sync();
      await setHabitDay(a, (await habitOf(a, id))!, day, now);
      expect(await dayIn(a, id)).toMatchObject({ count: 1, skipped: true });
    },
  );

  it.each([
    // [before the tap, after it, the day by now, the day after Undo]
    ['taken back by hand since', 1, 2, 1, 1],
    ['taken back to nothing since', 1, 2, 0, 0],
    ['undone already', 1, 2, 1, 1],
    ['one more since', 1, 2, 3, 2],
    ['cleared by the tap, one more since', 2, 0, 1, 3],
    ['cleared by the tap, put back already', 2, 0, 2, 2],
  ])('its Undo changes a day only once: %s', async (_, own, tapped, count, after) => {
    const { a, list } = await world();
    const id = await createHabit(
      a,
      { ...plain, amount: { unit: 'times', target: 9, step: 1 } },
      list,
    );
    await setCheckin(a, id, day, { count });
    await setHabitDay(a, (await habitOf(a, id))!, day, { count: own, own, tapped });
    expect(await dayIn(a, id)).toMatchObject({ count: after });
  });

  it('its Undo doesn’t make someone else’s skipped day the user’s', async () => {
    const { a, list } = await world();
    const id = await createHabit(a, plain, list);
    const h = (await habitOf(a, id))!;
    const skip = { [day]: { count: 0, skipped: true } };
    const with_ = (byPerson: typeof h.byPerson) => ({
      ...h,
      byPerson,
      data: { ...h.data, checkins: skip },
    });
    expect(dayAsItWas(with_({ [sam]: skip }), day, me).skipped).toBe(false);
    expect(dayAsItWas(with_({ [sam]: skip, [me]: skip }), day, me).skipped).toBe(true);
    expect(dayAsItWas(with_({}), day, me).skipped).toBe(true);
  });

  it('on someone else’s turn asks who did it, with whose turn is next for each answer', async () => {
    const { a, list } = await world();
    const id = await createHabit(a, chore, list);
    await setCheckin(a, id, '2026-11-10', { count: 1 });
    const h = (await habitOf(a, id))!;
    expect(await tap(a, id)).toEqual({ ask: 'who', turn: sam });
    expect(await dayIn(a, id)).toMatchObject({ count: 0 });
    expect(turnAfter(h, day, sam, me, people)).toBe(me);
    expect(turnAfter(h, day, me, me, people)).toBe(sam);
    expect(dayAsItWas(h, day, me)).toEqual({
      count: 0,
      skipped: false,
      own: 0,
      tapped: 1,
    });
  });
});
