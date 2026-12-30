/**
 * A routine moved on one device while another, which hadn't heard of it, checked in, edited or
 * joined it (AfgZ1ESQ): nothing the other one did is lost, and nobody's check-ins end up in a
 * list they weren't moved to.
 */
import { describe, expect, it } from 'vitest';
import {
  createComment,
  createHabit,
  createItem,
  createList,
  generateKey,
  habitLogRecordId,
  habitOf,
  MemoryStorage,
  moveHabit,
  moveItem,
  PAYLOAD_SCHEMA,
  setCheckin,
  SyncEngine,
  updateHabit,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import type { HabitLogPayload, HabitPayload } from '../../src/types/schema';

const anna = '00000000-0000-4000-8000-0000000000a2';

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
  const b = await device();
  const home = await createList(a, { name: 'Home', order: 'a0' });
  const flat = await createList(a, { name: 'Flat', order: 'a1' });
  return { server, a, b, device, home, flat };
}

const routine = (engine: SyncEngine, list: string | null, mode?: 'each') =>
  createHabit(
    engine,
    { name: 'Read', order: 'a0', startDate: '2025-11-01', ...(mode && { mode }) },
    list,
  );

const payloads = async (engine: SyncEngine, type: string) =>
  (await engine.storage.all()).filter((r) => r.payload?.type === type);

/** The counts of a routine's days, by user. */
async function counts(engine: SyncEngine, habit: string) {
  const all: Record<string, Record<string, number>> = {};
  for (const r of await payloads(engine, 'habitLog')) {
    const f = (r.payload as HabitLogPayload).fields;
    if (f.habit !== habit) continue;
    for (const [date, day] of Object.entries(f.days ?? {}))
      (all[f.user] ??= {})[date] = day.fields.count ?? 0;
  }
  return all;
}

/** Anna's check-ins of a routine in a list, as her device writes them. */
async function annaChecksIn(engine: SyncEngine, habit: string, list: string, date: string) {
  const t = engine.now();
  const idKey = (await engine.spaceIdKey(list, { create: true }))!;
  const id = await habitLogRecordId(idKey, habit, anna, Number(date.slice(0, 4)));
  const keyId = (await engine.currentKeyId(list))!;
  await engine.write({ spaceId: list, id, keyId }, () => ({
    type: 'habitLog',
    schema: PAYLOAD_SCHEMA,
    t,
    fields: {
      habit,
      user: anna,
      year: Number(date.slice(0, 4)),
      days: { [date]: { t, fields: { count: 1 } } },
    },
  }));
}

/** Sends what's written here; the answer to the pull before it says nothing new. */
async function pushOnly(engine: SyncEngine) {
  const { pull } = engine.transport;
  engine.transport.pull = async (cursors) => ({
    ...(await pull.call(engine.transport, cursors)),
    records: [],
    purged: [],
    cursors,
    more: false,
  });
  await engine.sync();
  engine.transport.pull = pull;
}

/** Deletes a routine for good, with its check-ins. */
async function purgeRoutine(engine: SyncEngine, id: string) {
  const logs = await payloads(engine, 'habitLog');
  const its = logs.filter((r) => (r.payload as HabitLogPayload).fields.habit === id);
  await engine.purge([id, ...its.map((r) => r.id)]);
}

/** Everyone synced until nothing is left to do, a new device too; all have the same routines. */
async function settled(devices: SyncEngine[], device: () => Promise<SyncEngine>) {
  for (let i = 0; i < 3; i++) for (const d of devices) await d.sync();
  const all = [...devices, await device()];
  await all.at(-1)!.sync();
  const records = await Promise.all(
    all.map(async (d) =>
      (await d.storage.all())
        .filter((r) => r.payload?.type.startsWith('habit'))
        .map((r) => [r.spaceId, r.id, r.payload])
        .sort((x, y) => String(x[1]).localeCompare(String(y[1]))),
    ),
  );
  for (const [i, d] of all.entries()) {
    expect(records[i]).toEqual(records[0]);
    expect(await d.hasChangesToPush()).toBe(false);
    expect(await d.rescued()).toEqual([]);
  }
}

describe('a routine moved while another device checked in', () => {
  const ways = [
    ['into a list', (w: { home: string; flat: string }) => [null, w.home]],
    ['from one list to another', (w: { home: string; flat: string }) => [w.home, w.flat]],
    ['out of a list', (w: { home: string; flat: string }) => [w.home, null]],
  ] as const;
  const orders = {
    'offline when it moved': async (a: SyncEngine, b: SyncEngine, checkIn: () => Promise<void>) => {
      await checkIn();
      await a.sync();
      await b.sync();
    },
    'synced before the move did': async (
      a: SyncEngine,
      b: SyncEngine,
      checkIn: () => Promise<void>,
    ) => {
      await checkIn();
      await b.sync();
      await a.sync();
    },
    'after the move, before it heard of it': async (
      a: SyncEngine,
      b: SyncEngine,
      checkIn: () => Promise<void>,
    ) => {
      await a.sync();
      await checkIn();
      await b.sync();
    },
  };
  for (const [way, spaces] of ways)
    for (const mode of [undefined, 'each'] as const)
      for (const [order, run] of Object.entries(orders))
        it(`${way}${mode ? ' (Each of us)' : ''}: checked in ${order}`, async () => {
          const w = await world();
          const { a, b } = w;
          const [from, to] = spaces(w) as [string | null, string | null];
          const id = await routine(a, from, from ? mode : undefined);
          await setCheckin(a, id, '2026-12-01', { count: 1 });
          await setCheckin(a, id, '2026-12-03', { count: 3 });
          await a.sync();
          await b.sync();
          const moved = await moveHabit(a, id, to, mode ?? 'together');
          await run(a, b, async () => {
            // The same day again, another one, one taken back, and the first of another year:
            // a log of its own, which the move never saw.
            await setCheckin(b, id, '2026-12-01', { count: 2 });
            await setCheckin(b, id, '2026-12-02', { count: 1 });
            await setCheckin(b, id, '2025-12-31', { count: 1 });
            if (to) await setCheckin(b, id, '2026-12-03', { count: 0 });
          });
          await settled([a, b], w.device);
          expect((await payloads(b, 'habit')).map((r) => r.id)).toEqual([moved]);
          expect(await counts(b, moved)).toEqual({
            [FAKE_USER_ID]: {
              '2025-12-31': 1,
              '2026-12-01': 2,
              '2026-12-02': 1,
              '2026-12-03': to ? 0 : 3,
            },
          });
          // Under the old one nothing is left.
          expect(await counts(b, id)).toEqual({});
        });

  for (const [way, spaces] of ways)
    it(`${way}: a check-in of a phone that never came back still counts`, async () => {
      const w = await world();
      const { a, b } = w;
      const [from, to] = spaces(w) as [string | null, string | null];
      const id = await routine(a, from);
      await a.sync();
      await b.sync();
      const moved = await moveHabit(a, id, to, 'together');
      await a.sync();
      // The phone hadn't heard of the move; it was lost right after.
      await setCheckin(b, id, '2026-12-01', { count: 1 });
      await pushOnly(b);
      await a.sync();
      await a.sync();
      expect(await counts(a, moved)).toEqual({ [FAKE_USER_ID]: { '2026-12-01': 1 } });
    });

  for (const [way, spaces] of ways)
    it(`${way}: check-ins two devices bring over again and again change nothing more`, async () => {
      const w = await world();
      const { a, b } = w;
      const [from, to] = spaces(w) as [string | null, string | null];
      const id = await routine(a, from);
      await setCheckin(a, id, '2026-12-01', { count: 1 });
      await a.sync();
      await b.sync();
      const moved = await moveHabit(a, id, to, 'together');
      await setCheckin(b, id, '2026-12-01', { count: 3 });
      await setCheckin(b, id, '2025-12-31', { count: 1 });
      const left = await payloads(b, 'habitLog');
      expect(left).toHaveLength(2);
      await settled([a, b], w.device);
      const brought = await payloads(a, 'habitLog');
      const all = { '2025-12-31': 1, '2026-12-01': 3 };
      expect(await counts(a, moved)).toEqual({ [FAKE_USER_ID]: all });
      for (let i = 0; i < 2; i++) {
        // Both have what was left behind again, before either hears of the other's.
        for (const d of [a, b])
          for (const { spaceId, id, keyId, payload } of left)
            await d.write({ spaceId, id, keyId }, () => payload!);
        await settled(i ? [b, a] : [a, b], w.device);
        const now = await payloads(a, 'habitLog');
        const of = (list: typeof now) => new Map(list.map((r) => [r.id, r.payload]));
        expect(of(now)).toEqual(of(brought));
      }
    });

  it('a rename and a new goal made elsewhere follow it; the list’s mode stays', async () => {
    const w = await world();
    const { a, b } = w;
    const id = await routine(a, null);
    await a.sync();
    await b.sync();
    await updateHabit(b, id, { name: 'Read a book', goal: { per: 'week', count: 3 } });
    const moved = await moveHabit(a, id, w.home, 'each');
    await a.sync();
    await settled([b, a], w.device);
    const h = (await habitOf(b, moved))!;
    expect(h.fields).toMatchObject({ name: 'Read a book', goal: { per: 'week', count: 3 } });
    expect(h.mode).toBe('each');
  });

  it('a name given before the one that moved along doesn’t come back', async () => {
    const w = await world();
    const { a, b, home, flat } = w;
    const id = await routine(a, home);
    await a.sync();
    await b.sync();
    await updateHabit(b, id, { name: 'Read a book' });
    // A's clock is past it, not in the same millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await updateHabit(a, id, { name: 'Read a page' });
    const moved = await moveHabit(a, id, flat);
    await a.sync();
    await settled([b, a], w.device);
    expect((await habitOf(a, moved))!.fields.name).toBe('Read a page');
  });

  it('who left on another device before the move isn’t back in after it', async () => {
    const w = await world();
    const { a, b, home, flat } = w;
    const id = await routine(a, home, 'each');
    const joins = async (engine: SyncEngine, on: boolean) => {
      const r = (await engine.storage.get(id))!;
      const t = engine.now();
      await engine.write({ spaceId: home, id, keyId: r.keyId }, (cur) => {
        const p = cur as HabitPayload;
        const joined = { ...p.fields.joined, [anna]: { t, fields: { on } } };
        return { ...p, fields: { ...p.fields, joined } } as HabitPayload;
      });
    };
    await joins(a, true);
    await a.sync();
    await b.sync();
    await joins(b, false);
    const moved = await moveHabit(a, id, flat, 'each');
    await a.sync();
    await settled([b, a], w.device);
    const { joined } = (await a.storage.get(moved))!.payload!.fields as HabitPayload['fields'];
    expect(joined![anna]!.fields.on).toBe(false);
    expect(joined![FAKE_USER_ID]!.fields.on).toBe(true);
  });

  it('a change made after the move wins over an older one that arrives later', async () => {
    const w = await world();
    const { a, b } = w;
    const id = await routine(a, null);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await a.sync();
    await b.sync();
    await setCheckin(b, id, '2026-12-01', { count: 2 });
    const moved = await moveHabit(a, id, w.home);
    await setCheckin(a, moved, '2026-12-01', { count: 5 });
    await a.sync();
    await settled([b, a], w.device);
    expect(await counts(a, moved)).toEqual({ [FAKE_USER_ID]: { '2026-12-01': 5 } });
  });

  it('moved twice before the other device hears of it', async () => {
    const w = await world();
    const { a, b } = w;
    const id = await routine(a, null);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await a.sync();
    await b.sync();
    await setCheckin(b, id, '2026-12-02', { count: 1 });
    await setCheckin(b, id, '2025-12-02', { count: 1 });
    const once = await moveHabit(a, id, w.home);
    await a.sync();
    const moved = await moveHabit(a, once, w.flat);
    await a.sync();
    await settled([b, a], w.device);
    expect(await counts(a, moved)).toEqual({
      [FAKE_USER_ID]: { '2025-12-02': 1, '2026-12-01': 1, '2026-12-02': 1 },
    });
  });

  it('others’ check-ins go from list to list, and stay behind out of one', async () => {
    const w = await world();
    const { a, b } = w;
    const id = await routine(a, w.home);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await annaChecksIn(a, id, w.home, '2026-12-01');
    await a.sync();
    await b.sync();
    const flat = await moveHabit(a, id, w.flat);
    // Her first of last year: what the move didn't know.
    await annaChecksIn(b, id, w.home, '2025-12-01');
    await b.sync();
    await settled([a, b], w.device);
    expect(await counts(a, flat)).toEqual({
      [FAKE_USER_ID]: { '2026-12-01': 1 },
      [anna]: { '2025-12-01': 1, '2026-12-01': 1 },
    });

    const own = await moveHabit(a, flat, null);
    await annaChecksIn(b, flat, w.flat, '2024-12-01');
    await setCheckin(b, flat, '2026-12-01', { count: 1 });
    await b.sync();
    await settled([a, b], w.device);
    // Together: what both did, added up, and their own check-in after that doesn't lower it.
    expect(await counts(a, own)).toEqual({
      [FAKE_USER_ID]: { '2025-12-01': 1, '2026-12-01': 2 },
    });
    // Hers that the move didn't know stay in the list: it may have been moved to another one too.
    const hers = (await payloads(a, 'habitLog')).filter((r) => r.spaceId === w.flat);
    expect(hers.map((r) => (r.payload as HabitLogPayload).fields.user)).toEqual([anna]);
  });

  it('moved to Only me here and to a list there: a member’s late check-in isn’t deleted', async () => {
    // Which copy counts goes by their IDs, and those are random: until it was each one's turn.
    const first = new Set<boolean>();
    for (let i = 0; first.size < 2 && i < 40; i++) {
      const w = await world();
      const { a, b, home, flat } = w;
      const id = await routine(a, home);
      await a.sync();
      await b.sync();
      const own = await moveHabit(a, id, null);
      const theirs = await moveHabit(b, id, flat);
      first.add(own < theirs);
      const c = await w.device();
      await c.sync();
      await annaChecksIn(c, id, home, '2026-12-01');
      await c.sync();
      await settled([a, b, c], w.device);
      const days = (await payloads(a, 'habitLog')).map(
        (r) => (r.payload as HabitLogPayload).fields,
      );
      expect(days.map((f) => [f.user, Object.keys(f.days!)])).toEqual([[anna, ['2026-12-01']]]);
    }
    expect(first.size).toBe(2);
  });

  it('moved to a list here, and to one and back to Only me there: a late check-in stays in Only me', async () => {
    // As above: until each copy had the smaller ID once.
    const first = new Set<boolean>();
    for (let i = 0; first.size < 2 && i < 40; i++) {
      const w = await world();
      const { a, b, home, flat } = w;
      const c = await w.device();
      const id = await routine(a, null);
      await setCheckin(a, id, '2026-12-01', { count: 1 });
      for (const d of [a, b, c]) await d.sync();
      const listed = await moveHabit(a, id, home);
      const own = await moveHabit(b, await moveHabit(b, id, flat), null);
      first.add(own < listed);
      // One in the year the moves knew, one in a year they didn't.
      await setCheckin(c, id, '2026-12-02', { count: 1 });
      await setCheckin(c, id, '2025-12-02', { count: 1 });
      await settled([a, b, c], w.device);
      expect(await counts(a, own)).toEqual({
        [FAKE_USER_ID]: { '2025-12-02': 1, '2026-12-01': 1, '2026-12-02': 1 },
      });
      expect(await counts(a, listed)).toEqual({ [FAKE_USER_ID]: { '2026-12-01': 1 } });
    }
    expect(first.size).toBe(2);
  });

  it('check-ins wait while the list it went to can only be viewed', async () => {
    const w = await world();
    const { server, a, b, home } = w;
    const id = await routine(a, null);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await a.sync();
    await b.sync();
    await setCheckin(b, id, '2026-12-01', { count: 2 });
    await setCheckin(b, id, '2025-12-02', { count: 1 });
    const moved = await moveHabit(a, id, home);
    await a.sync();
    server.roles.set(home, 'viewer');
    for (let i = 0; i < 3; i++) for (const d of [b, a]) await d.sync();
    expect(await counts(b, moved)).toEqual({ [FAKE_USER_ID]: { '2026-12-01': 1 } });
    server.roles.delete(home);
    await settled([b, a], w.device);
    expect(await counts(a, moved)).toEqual({
      [FAKE_USER_ID]: { '2025-12-02': 1, '2026-12-01': 2 },
    });
  });

  it('check-ins wait for a routine that gets here after its old one went', async () => {
    const w = await world();
    const { a, b, home, flat } = w;
    const id = await routine(a, home);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await a.sync();
    await b.sync();
    await setCheckin(b, id, '2026-12-01', { count: 2 });
    const moved = await moveHabit(a, id, flat);
    await a.sync();
    // B can't get at the other list yet.
    w.server.roles.set(flat, 'gone');
    for (let i = 0; i < 2; i++) await b.sync();
    expect((await b.rescued()).map((k) => k.payload.type)).toEqual(['habitLog']);
    w.server.roles.delete(flat);
    await settled([b, a], w.device);
    expect(await counts(a, moved)).toEqual({ [FAKE_USER_ID]: { '2026-12-01': 2 } });
  });

  it.each(['a list', 'Only me'])(
    'check-ins of a year the move from %s did not know follow the routine once it gets here',
    async (where) => {
      const { server, a, b, device, home, flat } = await world();
      const id = await routine(a, where === 'a list' ? home : null);
      await a.sync();
      await b.sync();
      const moved = await moveHabit(a, id, flat);
      await a.sync();
      await setCheckin(b, id, '2025-12-02', { count: 1 });
      // B can't get at the other list yet: only that the old routine is gone gets there.
      server.roles.set(flat, 'gone');
      for (let i = 0; i < 2; i++) await b.sync();
      const days = { [FAKE_USER_ID]: { '2025-12-02': 1 } };
      expect(await counts(b, id)).toEqual(days);
      server.roles.delete(flat);
      // (A still hasn't synced, so it's B that brings them.)
      await b.sync();
      expect(await counts(b, moved)).toEqual(days);
      expect(await counts(b, id)).toEqual({});
      await settled([b, a], device);
    },
  );

  it.each([
    ['a list', 'before the move'],
    ['a list', "while the move's purge is on its way"],
    ['Only me', 'before the move'],
    ['Only me', "while the move's purge is on its way"],
  ])(
    "what others did to a routine in %s %s goes to where it was moved, not to a cut-off move's copy",
    async (where, when) => {
      const { server, a: first, b, device, home, flat } = await world();
      let beforePurge: (() => Promise<void>) | undefined;
      const net = server.transport();
      const a = await SyncEngine.create({
        storage: first.storage,
        transport: {
          ...net,
          push: async (req) => {
            const run = req.purges?.length ? beforePurge : undefined;
            if (run) beforePurge = undefined;
            await run?.();
            return net.push(req);
          },
        },
        userId: FAKE_USER_ID,
        masterKey: (first as unknown as { masterKey: Uint8Array }).masterKey,
      });
      const id = await routine(a, where === 'a list' ? home : null);
      const third = await createList(a, { name: 'Third', order: 'a2' });
      await a.sync();
      await b.sync();
      // A check-in of a year the move copies, and one on another day and a name it doesn't know.
      await setCheckin(a, id, '2026-01-05', { count: 1 });
      await a.sync();
      await b.sync();
      const changes = async () => {
        await setCheckin(b, id, '2026-01-06', { count: 1 });
        await updateHabit(b, id, { name: 'Read more' });
        await b.sync();
      };
      if (when === 'before the move') await changes();
      else beforePurge = changes;
      // What a move of A's cut off after its copy left, under an ID before any other.
      const old = (await a.storage.get(id))!.payload as HabitPayload;
      const left = '00000000-0000-4000-8000-000000000001';
      const keyId = (await a.currentKeyId(third))!;
      const leave = (formerIds: string[]) =>
        a.write({ spaceId: third, id: left, keyId }, () => ({
          ...old,
          t: a.now(),
          fields: { ...old.fields, formerIds },
        }));
      await leave([id]);
      const moved = await moveHabit(a, id, flat);
      // One that says it came from there (anyone in the list can write that) gets nothing that was
      // only the user's own.
      if (where === 'Only me') await leave([id, moved]);
      await settled([a, b], device);
      expect(beforePurge).toBeUndefined();
      const days = { '2026-01-05': 1, '2026-01-06': 1 };
      expect(await counts(b, moved)).toEqual({ [FAKE_USER_ID]: days });
      expect((await habitOf(b, moved))?.fields.name).toBe('Read more');
    },
  );

  it('check-ins that were here before their routine went follow it too', async () => {
    const { a, b, device, home, flat } = await world();
    const id = await routine(a, home);
    await a.sync();
    await b.sync();
    // What a move cut off after its copy leaves: both, and check-ins on the old one.
    const old = (await a.storage.get(id))!.payload as HabitPayload;
    const copy = crypto.randomUUID();
    const keyId = (await a.currentKeyId(flat))!;
    await a.write({ spaceId: flat, id: copy, keyId }, () => ({
      ...old,
      t: a.now(),
      fields: { ...old.fields, formerIds: [id] },
    }));
    await setCheckin(a, id, '2026-01-05', { count: 1 });
    await annaChecksIn(a, id, home, '2026-01-05');
    await a.sync();
    await b.sync();
    // Then somebody else moves the old one to their Only me: only that it's gone gets here.
    await b.purge([id]);
    await b.sync();
    await a.sync();
    const all = { [FAKE_USER_ID]: { '2026-01-05': 1 }, [anna]: { '2026-01-05': 1 } };
    expect(await counts(a, copy)).toEqual(all);
    expect(await counts(a, id)).toEqual({});
    await settled([a, b], device);
    expect(await counts(b, copy)).toEqual(all);
  });

  it('a day copied by an app from before, with the time of the move, is only beaten by a newer one', async () => {
    for (const when of ['before', 'after'] as const) {
      const w = await world();
      const { a, b, home, flat } = w;
      const id = await routine(a, home);
      await setCheckin(a, id, '2026-12-01', { count: 1 });
      await a.sync();
      await b.sync();
      if (when === 'before') await setCheckin(b, id, '2026-12-01', { count: 2 });
      const moved = await moveHabit(a, id, flat);
      // As it wrote days: checked in anew.
      await setCheckin(a, moved, '2026-12-01', { count: 0 });
      await setCheckin(a, moved, '2026-12-01', { count: 1 });
      // B's clock is past it, not in the same millisecond.
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (when === 'after') await setCheckin(b, id, '2026-12-01', { count: 2 });
      await a.sync();
      await settled([b, a], w.device);
      expect(await counts(a, moved), when).toEqual({
        [FAKE_USER_ID]: { '2026-12-01': when === 'after' ? 2 : 1 },
      });
    }
  });

  it('a routine deleted for good takes the check-ins with it, and is no draft', async () => {
    const w = await world();
    const { a, b } = w;
    const id = await routine(a, null);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    await a.sync();
    await b.sync();
    await setCheckin(b, id, '2026-12-02', { count: 1 });
    await purgeRoutine(a, id);
    await a.sync();
    for (let i = 0; i < 2; i++) for (const d of [b, a]) await d.sync();
    expect(await payloads(b, 'habitLog')).toEqual([]);
    expect(await payloads(a, 'habitLog')).toEqual([]);
  });
});

describe('a list that names someone’s own routine as one it had before', () => {
  for (const how of ['purged', 'left without its routine'])
    it(`gets none of their check-ins (${how})`, async () => {
      const w = await world();
      const { a, b, home } = w;
      const id = await routine(a, null);
      await setCheckin(a, id, '2026-12-01', { count: 1 });
      await a.sync();
      await b.sync();
      await setCheckin(b, id, '2026-12-02', { count: 1 });
      // Someone else in the list: every editor can write this.
      const theirs = await routine(a, home);
      const r = (await a.storage.get(theirs))!;
      await a.write({ spaceId: home, id: theirs, keyId: r.keyId }, (cur) => {
        const p = cur as HabitPayload;
        return { ...p, t: a.now(), fields: { ...p.fields, formerIds: [id] } } as HabitPayload;
      });
      if (how === 'purged') await purgeRoutine(a, id);
      else await a.purge([id]);
      await a.sync();
      for (let i = 0; i < 3; i++) for (const d of [b, a]) await d.sync();
      const inList = async (d: SyncEngine) =>
        (await payloads(d, 'habitLog')).filter((x) => x.spaceId === home);
      expect(await inList(a)).toEqual([]);
      expect(await inList(b)).toEqual([]);
      expect(await counts(b, theirs)).toEqual({});
    });
});

describe('one record that can’t be brought over stops none of the others', () => {
  /** A task moved by `a` and edited on `b` meanwhile: `arrives` once everyone has the edit. */
  async function ordinary({ a, b, home, flat }: Awaited<ReturnType<typeof world>>) {
    const id = await createItem(a, home, { title: 'Tea', order: 'a0' });
    await a.sync();
    await b.sync();
    const edit = () => updateItem(b, id, { title: 'Green tea' });
    const move = () => moveItem(a, id, flat);
    const arrived = async (moved: string) => {
      for (const d of [a, b])
        expect((await d.storage.get(moved))!.payload!.fields).toMatchObject({ title: 'Green tea' });
    };
    return { edit, move, arrived };
  }

  /** Writes `formerIds` into a record of a list, as every editor of it can. */
  async function names(engine: SyncEngine, id: string, former: string) {
    const { spaceId, keyId } = (await engine.storage.get(id))!;
    await engine.write({ spaceId, id, keyId }, (cur) => {
      const p = cur as HabitPayload;
      return {
        ...p,
        t: engine.now(),
        fields: { ...p.fields, formerIds: [former] },
      } as HabitPayload;
    });
  }

  it('a routine that names a task as one it had been, and a task that names a routine', async () => {
    const w = await world();
    const { a, b, home } = w;
    const task = await createItem(a, home, { title: 'Milk', order: 'a0' });
    const kid = await createItem(a, home, { title: 'Oat', order: 'a0', parent: task });
    const id = await routine(a, home);
    await setCheckin(a, id, '2026-12-01', { count: 1 });
    const tea = await ordinary(w);
    // Kept on B, with what hangs on them: edits, a comment, a check-in.
    await updateItem(b, task, { title: 'Oat milk' });
    await updateHabit(b, id, { name: 'Read a book' });
    await setCheckin(b, id, '2026-12-01', { count: 2 });
    await setCheckin(b, id, '2025-12-01', { count: 1 });
    const comment = await createComment(b, task, { body: 'Two', author: FAKE_USER_ID });
    await tea.edit();

    const otherRoutine = await createHabit(
      a,
      { name: 'Run', order: 'a1', startDate: '2025-11-01' },
      home,
    );
    const otherTask = await createItem(a, home, { title: 'Bread', order: 'a1' });
    await names(a, otherRoutine, task);
    await names(a, otherTask, id);
    await a.purge([task]);
    await purgeRoutine(a, id);
    const moved = await tea.move();
    await a.sync();
    for (let i = 0; i < 3; i++) for (const d of [b, a]) await d.sync();

    await tea.arrived(moved);
    for (const d of [a, b]) {
      expect((await d.storage.get(otherRoutine))!.payload!.fields).toMatchObject({ name: 'Run' });
      expect((await d.storage.get(otherTask))!.payload!.fields).toMatchObject({ title: 'Bread' });
      expect(await counts(d, otherRoutine)).toEqual({});
      expect(await counts(d, otherTask)).toEqual({});
      // Under the task it was on, though that's gone: not under a routine.
      expect((await d.storage.get(kid))!.payload!.fields).toMatchObject({ parent: task });
    }
    const said = (await payloads(b, 'comment')).map((r) => [r.id, r.payload!.fields]);
    expect(said).toEqual([[comment, expect.objectContaining({ item: task })]]);
    // The task's edit is still kept, to be restored.
    expect((await b.rescued()).map((k) => k.id)).toContain(task);
  });

  /** Check-ins that fit into a record, but not two of these into one. */
  function many(t: string, from: number) {
    const day = (n: number) => new Date(Date.UTC(from, 0, 1 + n)).toISOString().slice(0, 10);
    const entry = { t, fields: { count: 1, for: 'x'.repeat(64) } };
    return Object.fromEntries(Array.from({ length: 2200 }, (_, n) => [day(n), entry]));
  }

  for (const how of ['kept', 'left in the list'])
    it(`check-ins too large for the moved routine’s (${how})`, async () => {
      const w = await world();
      const { a, b, home } = w;
      const id = await routine(a, home);
      const tea = await ordinary(w);
      const writes = async (d: SyncEngine, list: string, habit: string, from: number) => {
        const t = d.now();
        const idKey = (await d.spaceIdKey(list, { create: true }))!;
        const recordId = await habitLogRecordId(idKey, habit, anna, 2025);
        const keyId = (await d.currentKeyId(list))!;
        await d.write({ spaceId: list, id: recordId, keyId }, () => ({
          type: 'habitLog',
          schema: PAYLOAD_SCHEMA,
          t,
          fields: { habit, user: anna, year: 2025, days: many(t, from) },
        }));
      };
      // Known to the move, so its purge takes B's; or made in the new list after the move.
      if (how === 'kept') await writes(a, home, id, 2000);
      await a.sync();
      await b.sync();
      await writes(b, home, id, 2010);
      await setCheckin(b, id, '2026-12-01', { count: 2 });
      await setCheckin(b, id, '2024-12-01', { count: 1 });
      await tea.edit();
      const routineMoved = await moveHabit(a, id, w.flat);
      if (how !== 'kept') await writes(a, w.flat, routineMoved, 2000);
      const moved = await tea.move();
      await a.sync();
      for (let i = 0; i < 3; i++) for (const d of [b, a]) await d.sync();

      await tea.arrived(moved);
      for (const d of [a, b]) {
        const now = await counts(d, routineMoved);
        expect(now[FAKE_USER_ID]).toEqual({ '2024-12-01': 1, '2026-12-01': 2 });
        expect(Object.keys(now[anna]!)).toHaveLength(2200);
      }
      // What's too large isn't gone.
      const still =
        how === 'kept'
          ? (await b.rescued()).map((k) => k.payload)
          : (await payloads(b, 'habitLog')).filter((r) => r.spaceId === home).map((r) => r.payload);
      expect(still).toEqual([expect.objectContaining({ type: 'habitLog' })]);
    });
});

/**
 * Closes the app (never answers again) at a write, once `left` more have got through; with `then`,
 * refuses that one instead, as a full device does, and all after `then` more.
 */
class Closes extends MemoryStorage {
  left = Infinity;
  then?: number;
  private async write<T>(done: () => Promise<T>): Promise<T> {
    if (this.left-- <= 0) {
      if (this.then === undefined) return new Promise(() => {});
      if (this.left === -1 || this.then-- <= 0) throw new Error('database or disk is full');
    }
    return done();
  }
  /** A list a sync drops right after the next write, and how many more get through then. */
  drops?: { list: string; left: number };
  override async modify(...args: Parameters<MemoryStorage['modify']>) {
    const done = await this.write(() => super.modify(...args));
    if (this.drops) {
      const { list, left } = this.drops;
      this.drops = undefined;
      await super.remove([list]);
      this.left = left;
    }
    return done;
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

describe('a routine moved as the app is closed is there once, with every day', () => {
  for (const [from, to] of [
    ['Only me', 'a list'],
    ['a list', 'another list'],
    ['a list', 'Only me'],
  ] as const)
    for (const synced of [true, false])
      it(`from ${from} to ${to}, ${synced ? 'with a server' : 'without one'}`, async () => {
        const wrong: string[] = [];
        let cut = 0;
        for (let left = 0; ; left++) {
          const server = new FakeServer();
          const masterKey = await generateKey();
          const start = (storage: MemoryStorage) =>
            SyncEngine.create({
              storage,
              transport: server.transport(),
              userId: FAKE_USER_ID,
              masterKey,
            });
          const storage = new Closes();
          const a = await start(storage);
          const home = await createList(a, { name: 'Home', order: 'a0' });
          const flat = await createList(a, { name: 'Flat', order: 'a1' });
          const id = await routine(a, from === 'Only me' ? null : home);
          await setCheckin(a, id, '2025-12-31', { count: 1 });
          await setCheckin(a, id, '2026-01-05', { count: 1 });
          if (synced) await a.sync();
          const b = await start(new MemoryStorage());
          if (synced) {
            await b.sync();
            await setCheckin(b, id, '2026-01-06', { count: 1 });
          }
          storage.left = left;
          const moving = moveHabit(a, id, to === 'Only me' ? null : flat).then(() => true);
          const closed = new Promise<boolean>((r) => setTimeout(() => r(false), 25));
          const through = await Promise.race([moving, closed]);
          storage.left = Infinity;
          if (!through) cut++;
          const again = await start(storage);
          const devices = synced ? [again, b] : [again];
          if (synced) for (let i = 0; i < 3; i++) for (const d of devices) await d.sync();
          for (const d of devices) {
            const all = await payloads(d, 'habit');
            const days = await Promise.all(all.map((r) => counts(d, r.id)));
            const want = { '2025-12-31': 1, '2026-01-05': 1, ...(synced && { '2026-01-06': 1 }) };
            const is = JSON.stringify(
              days.map((x) => Object.entries(x[FAKE_USER_ID] ?? {}).sort()),
            );
            const should = JSON.stringify([Object.entries(want).sort()]);
            const prefs = (await payloads(d, 'habitPrefs')).length;
            if (is !== should || prefs !== 1)
              wrong.push(`${d === b ? 'b' : 'a'} after ${left} writes: ${is}, ${prefs} prefs`);
          }
          if (through) break;
        }
        expect(wrong).toEqual([]);
        expect(cut).toBeGreaterThan(3);
      });
});

describe('a routine whose move was cut off, there twice until the next start', () => {
  const day = '2026-01-05';

  /** A routine moved from Home to Flat, closed before the old one went, as another tab has it. */
  async function cutOff(
    synced: boolean,
    from: 'Home' | 'Only me' = 'Home',
    to: 'Flat' | 'Only me' = 'Flat',
    before?: (a: SyncEngine, id: string, home: string) => Promise<void>,
  ) {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const start = (storage: MemoryStorage) =>
      SyncEngine.create({
        storage,
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
      });
    const storage = new Closes();
    const a = await start(storage);
    const home = await createList(a, { name: 'Home', order: 'a0' });
    const flat = await createList(a, { name: 'Flat', order: 'a1' });
    const id = await routine(a, from === 'Home' ? home : null);
    await updateHabit(a, id, { reminders: ['08:00'], category: 'health' });
    await setCheckin(a, id, day, { count: 1 });
    await before?.(a, id, home);
    if (synced) await a.sync();
    storage.left = 2;
    void moveHabit(a, id, to === 'Flat' ? flat : null);
    await new Promise((resolve) => setTimeout(resolve, 25));
    storage.left = Infinity;
    const all = await payloads(a, 'habit');
    expect(all).toHaveLength(2);
    const copy = all.find((r) => r.id !== id)!.id;
    const again = async () => {
      const b = await start(storage);
      if (synced) await b.sync();
      expect(
        await storage.getMeta('cutMoves').then((x) => JSON.parse(x ?? '[]') as unknown[]),
      ).toEqual([]);
      return b;
    };
    /** Another member's app, which hadn't heard of the move. */
    const other = () => start(new MemoryStorage());
    return { tab: a, storage, home, flat, id, copy, again, other };
  }

  for (const synced of [true, false]) {
    const how = synced ? 'with a server' : 'without one';

    it(`takes along what was done to the old one since (${how})`, async () => {
      for (const from of ['Home', 'Only me'] as const) {
        const c = await cutOff(synced, from);
        await setCheckin(c.tab, c.id, '2026-01-06', { count: 1 });
        await setCheckin(c.tab, c.id, '2027-01-01', { count: 1 });
        await setCheckin(c.tab, c.copy, '2026-01-07', { count: 1 });
        await updateHabit(c.tab, c.id, { name: 'Read more', reminders: ['09:30'] });
        await updateHabit(c.tab, c.copy, { category: 'mind' });
        const b = await c.again();
        expect(
          (await payloads(b, 'habit')).map((r) => r.id),
          from,
        ).toEqual([c.copy]);
        const h = (await habitOf(b, c.copy))!;
        expect(h.fields.name, from).toBe('Read more');
        expect([h.reminders, h.category], from).toEqual([['09:30'], 'mind']);
        expect(await counts(b, c.copy), from).toEqual({
          [FAKE_USER_ID]: { [day]: 1, '2026-01-06': 1, '2026-01-07': 1, '2027-01-01': 1 },
        });
        expect(await payloads(b, 'habitPrefs'), from).toHaveLength(1);
      }
    });

    it(`leaves the one that is left where the other was archived, trashed or deleted (${how})`, async () => {
      for (const what of ['archived', 'trashed', 'deleted'] as const)
        for (const which of ['copy', 'old one'] as const) {
          const c = await cutOff(synced);
          const [gone, stays] = which === 'copy' ? [c.copy, c.id] : [c.id, c.copy];
          const now = new Date().toISOString();
          if (what === 'deleted') await purgeRoutine(c.tab, gone);
          else
            await updateHabit(c.tab, gone, {
              [what === 'archived' ? 'archivedAt' : 'deletedAt']: now,
            });
          for (let i = 0; i < 2; i++) {
            const b = await c.again();
            const h = await habitOf(b, stays);
            const where = `${which} ${what}, start ${i + 1}`;
            expect(h, where).toBeTruthy();
            expect([h!.fields.deletedAt ?? null, h!.archivedAt ?? null], where).toEqual([
              null,
              null,
            ]);
            expect(await counts(b, stays), where).toEqual({ [FAKE_USER_ID]: { [day]: 1 } });
          }
        }
    });
  }

  it("out of a list: stays there too where another member checked in since, whose days don't go along", async () => {
    for (const since of ['the same year', 'a new year', 'nothing'] as const) {
      // Her first day is in what the move copied.
      const first = '2026-01-07';
      const c = await cutOff(true, 'Home', 'Only me', (a, id, home) =>
        annaChecksIn(a, id, home, first),
      );
      const b = await c.other();
      await b.sync();
      const date = since === 'a new year' ? '2027-01-01' : '2026-01-08';
      if (since !== 'nothing') {
        await annaChecksIn(b, c.id, c.home, date);
        await b.sync();
      }
      for (let i = 0; i < 2; i++) {
        const d = await c.again();
        const ids = (await payloads(d, 'habit')).map((r) => r.id).sort();
        expect(ids, since).toEqual(since === 'nothing' ? [c.copy] : [c.copy, c.id].sort());
        if (since !== 'nothing')
          expect(await counts(d, c.id), since).toEqual({
            [FAKE_USER_ID]: { [day]: 1 },
            [anna]: { [first]: 1, [date]: 1 },
          });
      }
      await b.sync();
      expect((await counts(b, c.id))[anna], since).toEqual(
        since === 'nothing' ? undefined : { [first]: 1, [date]: 1 },
      );
    }
  });

  it("out of a list: stays there too while something in the list can't be read yet", async () => {
    for (const what of ['a day more', 'a new year'] as const) {
      const c = await cutOff(true, 'Home', 'Only me', (a, id, home) =>
        annaChecksIn(a, id, home, '2026-01-07'),
      );
      const logs = await payloads(c.tab, 'habitLog');
      const { id: her } = logs.find((r) => (r.payload as HabitLogPayload).fields.user === anna)!;
      const hers = (await c.storage.get(her))!;
      // Under a key of the list that this device doesn't have yet
      const id = what === 'a day more' ? hers.id : 'her-new-year';
      await c.storage.modify([id], (r) => ({
        ...(r ?? { ...hers, id, payload: null, dirty: false, synced: null }),
        pending: {
          id,
          space_id: c.home,
          key_id: `${c.home}:99`,
          seq: hers.seq + 1000,
          ciphertext: new Uint8Array(64),
        },
      }));
      const d = await c.again();
      const ids = (await payloads(d, 'habit')).map((r) => r.id).sort();
      expect(ids, what).toEqual([c.copy, c.id].sort());
    }
  });

  it('a move a full device could not make leaves it in one place, with every day', async () => {
    const wrong: string[] = [];
    let refused = 0;
    for (const synced of [true, false])
      for (const from of ['Only me', 'Home'] as const)
        for (let then = 0; then < 6; then++)
          for (let left = 0; left < 9; left++) {
            const w = await full(synced, from);
            Object.assign(w.storage, { left, then });
            if (!(await moveHabit(w.a, w.id, w.flat).catch(() => null))) refused++;
            Object.assign(w.storage, { left: Infinity, then: undefined });
            const is = await w.after();
            if (is !== w.want)
              wrong.push(`${from}, ${synced}, ${left} writes, then ${then}: ${is}`);
          }
    expect(wrong).toEqual([]);
    expect(refused).toBeGreaterThan(20);
  });

  it('a move to a list dropped meanwhile, which a full device could not take back, is taken back later', async () => {
    const wrong: string[] = [];
    let undoing = 0;
    for (const from of ['Only me', 'Home', 'Home, set up by someone else'] as const)
      for (const goesOn of [false, true])
        for (let left = 0; left < 12; left++) {
          const w = await full(false, from);
          const list = (await w.storage.get(w.flat))!;
          Object.assign(w.storage, { drops: { list: w.flat, left }, then: 0 });
          expect(await moveHabit(w.a, w.id, w.flat).catch(() => null)).toBeNull();
          Object.assign(w.storage, { left: Infinity, then: undefined });
          const copy = (await payloads(w.a, 'habit')).find((r) => r.id !== w.id);
          const noted = (await w.storage.getMeta('cutMoves'))?.includes('"undoing"');
          // The list is back (a later sync), and somebody goes on with the copy: a year it didn't have.
          await w.storage.modify([w.flat], () => list);
          const on = goesOn && copy && noted;
          if (copy && noted) undoing++;
          if (on) await setCheckin(w.a, copy.id, '2027-01-01', { count: 1 });
          const is = await w.after();
          const both = JSON.stringify([
            ['2025-12-31', day],
            ['2025-12-31', day, '2027-01-01'],
          ]);
          if (is !== (on ? both : w.want))
            wrong.push(`${from}, ${left} writes, goes on: ${goesOn}: ${is}`);
        }
    expect(wrong).toEqual([]);
    expect(undoing).toBeGreaterThan(5);
  });

  /** A routine with days in two years; `after`: what each has at the next start, and any orphans. */
  async function full(synced: boolean, from: 'Only me' | 'Home' | 'Home, set up by someone else') {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const storage = new Closes();
    const start = () =>
      SyncEngine.create({
        storage,
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
      });
    const a = await start();
    const home = await createList(a, { name: 'Home', order: 'a0' });
    const flat = await createList(a, { name: 'Flat', order: 'a1' });
    const id = await routine(a, from === 'Only me' ? null : home);
    // This user set nothing of their own for it.
    if (from === 'Home, set up by someone else')
      await a.purge((await payloads(a, 'habitPrefs')).map((r) => r.id));
    await setCheckin(a, id, '2025-12-31', { count: 1 });
    await setCheckin(a, id, day, { count: 1 });
    if (synced) await a.sync();
    const after = async () => {
      const b = await start();
      if (synced) for (let i = 0; i < 2; i++) await b.sync();
      const all = await payloads(b, 'habit');
      const days = await Promise.all(
        all.map(async (r) => Object.keys((await counts(b, r.id))[FAKE_USER_ID] ?? {}).sort()),
      );
      const there = all.map((r) => r.id);
      const orphans = [...(await payloads(b, 'habitLog')), ...(await payloads(b, 'habitPrefs'))]
        .map((r) => (r.payload as HabitLogPayload).fields)
        .filter((f) => !there.includes(f.habit));
      return JSON.stringify([
        ...days.sort((x, y) => x.length - y.length),
        ...orphans.map(() => 'orphan'),
      ]);
    };
    return { a, storage, id, flat, after, want: JSON.stringify([['2025-12-31', day]]) };
  }
});
