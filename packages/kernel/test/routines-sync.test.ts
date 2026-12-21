/**
 * Routines (FLp1jgIl) through sync: two devices of one user, and a client from before routine
 * kinds meeting one (the Android app and the watch lag a release behind: they must not crash or
 * lose anything, and show at worst a plain routine).
 */
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { dayState, habitStats, resolveHabit } from '@ensydo/kernel';
import { generateKey } from '@ensydo/kernel';
import { setFields } from '@ensydo/kernel';
import {
  checkInOnce,
  createHabit,
  createList,
  habitOf,
  moveHabit,
  setCheckin,
  updateHabit,
} from '@ensydo/kernel';
import { habitFireTimes } from '@ensydo/kernel';
import { MAX_DAY_AMOUNT, routineStats, turnOf } from '@ensydo/kernel';
import {
  HabitAmountSchema,
  HabitCheckinSchema,
  HabitFieldsSchema,
  parsePayload,
} from '@ensydo/kernel';
import type { HabitLogPayload, HabitPayload, HabitPrefsPayload } from '../src/types/schema';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

const sam = '00000000-0000-4000-8000-0000000000a2';

async function world() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
    });
  const a = await device();
  const list = await createList(a, { name: 'Home', order: 'a0' });
  return { a, device, list };
}

const habitIn = async (engine: SyncEngine, id: string) =>
  project(await engine.storage.all(), { me: () => FAKE_USER_ID }).habits.find((h) => h.id === id);

const recordOf = async (engine: SyncEngine, id: string) =>
  (await engine.storage.get(id))!.payload as HabitPayload;

/** The habit fields a client from before routines validated against (no routine parts). */
const OldHabitFields = v.object(
  Object.fromEntries(
    Object.entries(HabitFieldsSchema.entries).filter(
      ([k]) => !['kind', 'often', 'amount', 'who'].includes(k),
    ),
  ),
);
const OldCheckin = v.object({
  ...HabitCheckinSchema.entries,
  fields: v.object({
    count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999))),
    skipped: v.optional(v.boolean()),
  }),
});

describe('routines on two devices', () => {
  it('a chore with turns, amounts and a check-in for someone else reach the other device', async () => {
    const { a, device, list } = await world();
    const id = await createHabit(
      a,
      {
        name: 'Hoover',
        order: 'a0',
        startDate: '2026-11-01',
        kind: 'chore',
        often: { type: 'every', n: 1, unit: 'week', from: 'done' },
        who: { mode: 'turns', members: [FAKE_USER_ID, sam] },
      },
      list,
    );
    // Older clients get a goal they know.
    expect((await recordOf(a, id)).fields.goal).toEqual({ per: 'week', count: 1 });
    // I tick it off for Sam: in my log, credited to her.
    await setCheckin(a, id, '2026-11-20', { count: 1, for: sam });
    await a.sync();
    const b = await device();
    await b.sync();
    const h = (await habitIn(b, id))!;
    expect(h.routine).toEqual({
      kind: 'chore',
      often: { type: 'every', n: 1, unit: 'week', from: 'done' },
      amount: { target: 1, unit: 'times', step: 1 },
      who: { mode: 'turns', members: [FAKE_USER_ID, sam] },
    });
    expect(h.byPerson[FAKE_USER_ID]?.['2026-11-20']).toEqual({
      count: 1,
      skipped: false,
      for: sam,
    });
    // Sam was credited, so it's my turn (I never did it for myself).
    expect(turnOf(h)).toBe(FAKE_USER_ID);
    // B changes it back to done by me ("Done by you · Change"), A edits the name meanwhile.
    await setCheckin(b, id, '2026-11-20', { for: null });
    await updateHabit(a, id, { name: 'Hoover the flat' });
    await b.sync();
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      const x = (await habitIn(e, id))!;
      expect(x.name).toBe('Hoover the flat');
      expect(x.byPerson[FAKE_USER_ID]?.['2026-11-20']).toEqual({ count: 1, skipped: false });
      expect(turnOf(x)).toBe(sam);
    }
  });

  it('amounts above 999 (2000 ml a day) reach the other device', async () => {
    const { a, device } = await world();
    const id = await createHabit(a, {
      name: 'Water',
      order: 'a0',
      startDate: '2026-11-01',
      amount: { target: 2000, unit: 'ml', step: 250 },
    });
    await setCheckin(a, id, '2026-11-20', { count: 2000 });
    await setCheckin(a, id, '2026-11-21', { count: MAX_DAY_AMOUNT });
    await a.sync();
    const b = await device();
    await b.sync();
    const h = (await habitIn(b, id))!;
    expect(h.routine.amount).toEqual({ target: 2000, unit: 'ml', step: 250 });
    expect(h.data.checkins['2026-11-20']).toEqual({ count: 2000, skipped: false });
    expect(h.data.checkins['2026-11-21']?.count).toBe(MAX_DAY_AMOUNT);
    expect(dayState(h.data, '2026-11-20', '2026-11-26')).toBe('done');
    // A client from before (999 at most) keeps them unopened: pending, so nothing is overwritten.
    const log = (await a.storage.all()).find(
      (r) => r.payload?.type === 'habitLog' && r.payload.fields.habit === id,
    )!.payload as HabitLogPayload;
    expect(() => v.parse(OldCheckin, log.fields.days!['2026-11-20'])).toThrow();
    const OldAmount = v.object({
      ...HabitAmountSchema.entries,
      target: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999)),
    });
    const amount = (await recordOf(a, id)).fields.amount;
    expect(() => v.parse(OldAmount, amount)).toThrow();
  });

  it('kind, how often and how much changed on one device, a check-in on the other: all kept', async () => {
    const { a, device } = await world();
    const id = await createHabit(a, { name: 'Read', order: 'a0', startDate: '2026-11-01' });
    await a.sync();
    const b = await device();
    await b.sync();
    await updateHabit(a, id, {
      often: { type: 'times', per: 'week', count: 4 },
      amount: { target: 20, unit: 'pages', step: 5 },
    });
    await setCheckin(b, id, '2026-11-24', { count: 25 });
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b]) {
      const h = (await habitIn(e, id))!;
      expect(h.routine.often).toEqual({ type: 'times', per: 'week', count: 4 });
      expect(h.routine.amount).toEqual({ target: 20, unit: 'pages', step: 5 });
      expect(h.goal).toEqual({ per: 'week', count: 4 });
      expect(h.data.checkins['2026-11-24']?.count).toBe(25);
    }
    // A reminder's Done adds one step.
    expect(await checkInOnce(a, id, '2026-11-25')).toBe(true);
    expect((await habitOf(a, id))!.data.checkins['2026-11-25']?.count).toBe(5);
  });

  it('an Avoid routine: a reminder never logs a slip; days without one are kept', async () => {
    const { a } = await world();
    const id = await createHabit(a, {
      name: 'No phone in bed',
      order: 'a0',
      startDate: '2026-11-01',
      kind: 'avoid',
      often: { type: 'times', per: 'day', count: 0 },
    });
    expect(await checkInOnce(a, id, '2026-11-10')).toBe(false);
    await setCheckin(a, id, '2026-11-17', { count: 1 });
    const h = (await habitOf(a, id))!;
    expect(routineStats(h.data, '2026-11-26')).toMatchObject({ streak: 9, best: 16 });
  });

  it('moving a routine to another list keeps its parts and whom check-ins were for', async () => {
    const { a, list } = await world();
    const other = await createList(a, { name: 'Flat', order: 'a1' });
    const id = await createHabit(
      a,
      {
        name: 'Bins',
        order: 'a0',
        startDate: '2026-11-01',
        kind: 'chore',
        often: { type: 'every', n: 2, unit: 'week', from: 'done' },
        amount: { target: 2, unit: 'bags', step: 1 },
        who: { mode: 'one', person: sam },
      },
      list,
    );
    await setCheckin(a, id, '2026-11-20', { count: 2, for: sam });
    const moved = await moveHabit(a, id, other);
    const h = (await habitOf(a, moved))!;
    expect(h.routine).toMatchObject({
      kind: 'chore',
      often: { n: 2, unit: 'week' },
      amount: { unit: 'bags' },
      who: { mode: 'one', person: sam },
    });
    expect(h.byPerson[FAKE_USER_ID]?.['2026-11-20']).toMatchObject({ count: 2, for: sam });
    // Into the personal space: no Who, nobody to credit.
    const mine = (await habitOf(a, await moveHabit(a, moved, null)))!;
    expect(mine.routine.who).toBeNull();
    expect(mine.data.checkins['2026-11-20']).toEqual({ count: 2, skipped: false });
  });

  it('hourly reminders (24 a day) reach the other device and fire every hour (tCostquF)', async () => {
    const { a, device } = await world();
    const id = await createHabit(a, { name: 'Drink water', order: 'a0', startDate: '2026-11-01' });
    const hourly = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
    await updateHabit(a, id, { reminders: hourly });
    await a.sync();
    const b = await device();
    await b.sync();
    const h = (await habitOf(b, id))!;
    expect(h.reminders).toEqual(hourly);
    const day = habitFireTimes(h, new Date(2026, 10, 27, 23, 59), 1, 2);
    expect(day.map((t) => t.getHours())).toEqual(hourly.map((_, i) => i));
    // A 25th time is more than a routine takes.
    const prefs = (await b.storage.all())
      .map((r) => r.payload)
      .find((p) => p?.type === 'habitPrefs') as HabitPrefsPayload;
    const fields = { ...prefs.fields, reminders: [...hourly, '23:30'] };
    expect(() => parsePayload({ ...prefs, fields })).toThrow(v.ValiError);
  });
});

describe('switching kinds and older goals', () => {
  it('a switch of kind and back keeps how often', async () => {
    const { a } = await world();
    const id = await createHabit(a, {
      name: 'Run',
      order: 'a0',
      startDate: '2026-11-01',
      goal: { per: 'week', count: 3 },
    });
    await updateHabit(a, id, { kind: 'avoid' });
    expect((await habitOf(a, id))!.routine.often).toEqual({ type: 'times', per: 'week', count: 3 });
    await updateHabit(a, id, { kind: 'build' });
    const h = (await habitOf(a, id))!;
    expect(h.routine).toMatchObject({
      kind: 'build',
      often: { type: 'times', per: 'week', count: 3 },
    });
    expect(h.fields.goal).toEqual({ per: 'week', count: 3 });
  });

  it('a goal set after `often` counts for reminders and moves too', async () => {
    const { a, list } = await world();
    const id = await createHabit(a, {
      name: 'Stretch',
      order: 'a0',
      startDate: '2026-11-01',
      often: { type: 'times', per: 'month', count: 10 },
    });
    // As an older client sets it: only `goal`, later.
    const r = (await a.storage.get(id))!;
    const next = a.editClock();
    await a.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) =>
      setFields(cur as HabitPayload, { goal: { per: 'day', count: 2 } }, next),
    );
    expect((await habitOf(a, id))!.routine.often).toEqual({ type: 'times', per: 'day', count: 2 });
    // A reminder's Done twice reaches twice a day.
    expect(await checkInOnce(a, id, '2026-11-20')).toBe(true);
    expect(await checkInOnce(a, id, '2026-11-20')).toBe(true);
    expect(await checkInOnce(a, id, '2026-11-20')).toBe(false);
    const moved = await moveHabit(a, id, list);
    expect((await habitOf(a, moved))!.routine.often).toEqual({
      type: 'times',
      per: 'day',
      count: 2,
    });
    // A kind switch keeps it too.
    await updateHabit(a, moved, { kind: 'avoid' });
    expect((await habitOf(a, moved))!.routine.often).toEqual({
      type: 'times',
      per: 'day',
      count: 2,
    });
  });
});

describe('a client from before routine kinds', () => {
  it('reads every new kind as a plain routine and keeps what it doesn’t know', async () => {
    const { a, list } = await world();
    const ids = [
      await createHabit(a, {
        name: 'No sugar',
        order: 'a0',
        startDate: '2026-11-01',
        kind: 'avoid',
        often: { type: 'times', per: 'week', count: 2 },
        amount: { target: 30, unit: 'g', step: 10 },
      }),
      await createHabit(
        a,
        {
          name: 'Bathroom',
          order: 'a1',
          startDate: '2026-11-01',
          kind: 'chore',
          often: { type: 'every', n: 1, unit: 'month', from: 'done' },
          who: { mode: 'turns', members: [FAKE_USER_ID, sam] },
        },
        list,
      ),
      await createHabit(a, {
        name: 'Swim',
        order: 'a2',
        startDate: '2026-11-01',
        often: { type: 'every', n: 3, unit: 'day', from: 'done' },
      }),
    ];
    await setCheckin(a, ids[1]!, '2026-11-20', { count: 1, for: sam });
    for (const id of ids) {
      const habit = await recordOf(a, id);
      // What it validates against still takes it, so it reads the record…
      expect(() => v.parse(OldHabitFields, habit.fields)).not.toThrow();
      // …and shows it with the goal it knows, the habit functions not tripping on anything.
      const old = resolveHabit(
        {
          id,
          spaceId: list,
          listId: null,
          fields: v.parse(OldHabitFields, habit.fields) as HabitPayload['fields'],
          prefs: null,
          logs: [],
        },
        FAKE_USER_ID,
      );
      expect(old.routine.kind).toBe('build');
      expect(() => habitStats(old.data, '2026-11-26')).not.toThrow();
      // A daily goal (Avoid's stand-in) or a weekly one (the others').
      expect(['missed', 'none']).toContain(dayState(old.data, '2026-11-25', '2026-11-26'));
    }
    // A check-in with `for` is still a check-in it can read.
    const log = (await a.storage.all()).find(
      (r) => r.payload?.type === 'habitLog' && r.payload.fields.habit === ids[1],
    )!.payload as HabitLogPayload;
    expect(() => v.parse(OldCheckin, log.fields.days!['2026-11-20'])).not.toThrow();
  });

  it('its edits keep the routine’s parts; its goal change wins only for Do routines', async () => {
    const { a, device } = await world();
    const avoid = await createHabit(a, {
      name: 'No sugar',
      order: 'a0',
      startDate: '2026-11-01',
      kind: 'avoid',
      often: { type: 'times', per: 'week', count: 2 },
    });
    const build = await createHabit(a, {
      name: 'Read',
      order: 'a1',
      startDate: '2026-11-01',
      often: { type: 'times', per: 'month', count: 10 },
      amount: { target: 20, unit: 'pages', step: 5 },
    });
    await a.sync();
    // The old device: it parses (unknown fields kept, as in older builds) and writes the whole
    // record back with only the fields it knows changed.
    const old = await device();
    await old.sync();
    const next = old.editClock();
    for (const [id, change] of [
      [avoid, { name: 'No sweets', goal: { per: 'day', count: 2 } }],
      [build, { goal: { per: 'day', count: 2 } }],
    ] as const) {
      const r = (await old.storage.get(id))!;
      await old.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) =>
        parsePayload(setFields(cur as HabitPayload, change, next)),
      );
    }
    await old.sync();
    await a.sync();
    const av = (await habitIn(a, avoid))!;
    expect(av.name).toBe('No sweets');
    expect(av.routine).toMatchObject({
      kind: 'avoid',
      often: { type: 'times', per: 'week', count: 2 },
    });
    const bd = (await habitIn(a, build))!;
    // The goal it set is newer than `often`: twice a day it is; the amount stays.
    expect(bd.routine.often).toEqual({ type: 'times', per: 'day', count: 2 });
    expect(bd.routine.amount).toEqual({ target: 20, unit: 'pages', step: 5 });
    expect((await recordOf(a, build)).fields.often).toEqual({
      type: 'times',
      per: 'month',
      count: 10,
    });
  });
});

describe('a routine’s description (PPEBEJPI)', () => {
  it('reaches the other device; the newer edit wins; cleared, it reads as none', async () => {
    const { a, device } = await world();
    const id = await createHabit(a, {
      name: 'Read',
      description: 'Before bed, **no phone**',
      order: 'a0',
      startDate: '2026-11-01',
    });
    await a.sync();
    const b = await device();
    await b.sync();
    expect((await habitIn(b, id))!.description).toBe('Before bed, **no phone**');
    // Both edit it offline: the later one wins on both, the other's name change stays.
    await updateHabit(a, id, { description: 'From a' });
    await updateHabit(b, id, { name: 'Read more' });
    await updateHabit(b, id, { description: 'Now: [Dune](https://example.com/dune)' });
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b])
      expect(await habitIn(e, id)).toMatchObject({
        name: 'Read more',
        description: 'Now: [Dune](https://example.com/dune)',
      });
    await updateHabit(a, id, { description: '' });
    await a.sync();
    await b.sync();
    expect((await habitIn(b, id))!.description).toBe('');
    // A routine that never had one reads as none too.
    const plain = await createHabit(a, { name: 'Swim', order: 'a1', startDate: '2026-11-01' });
    expect((await recordOf(a, plain)).fields).not.toHaveProperty('description');
    expect((await habitIn(a, plain))!.description).toBe('');
  });

  it('moves along to another list and back', async () => {
    const { a, list } = await world();
    const id = await createHabit(a, {
      name: 'Water the plants',
      description: 'Balcony and *kitchen herbs*',
      order: 'a0',
      startDate: '2026-11-01',
    });
    const shared = await moveHabit(a, id, list);
    expect((await habitIn(a, shared))!.description).toBe('Balcony and *kitchen herbs*');
    const back = await moveHabit(a, shared, null);
    expect((await habitIn(a, back))!.description).toBe('Balcony and *kitchen herbs*');
  });

  it('an older client’s edit keeps it', async () => {
    const { a, device } = await world();
    const id = await createHabit(a, {
      name: 'No sugar',
      description: 'Fruit is fine',
      order: 'a0',
      startDate: '2026-11-01',
    });
    await a.sync();
    const old = await device();
    await old.sync();
    // Its schema has no description: it parses, keeps what it doesn't know and writes it back.
    const r = (await old.storage.get(id))!;
    const OldFields = v.object(
      Object.fromEntries(
        Object.entries(OldHabitFields.entries).filter(([k]) => k !== 'description'),
      ),
    );
    expect(() => v.parse(OldFields, (r.payload as HabitPayload).fields)).not.toThrow();
    await old.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) =>
      parsePayload(setFields(cur as HabitPayload, { name: 'No sweets' }, old.editClock())),
    );
    await old.sync();
    await a.sync();
    expect(await habitIn(a, id)).toMatchObject({ name: 'No sweets', description: 'Fruit is fine' });
  });
});
