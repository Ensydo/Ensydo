/**
 * Lists made for a routine (List.forRoutine; docs/decisions/2026-12-04-routines-filed-by-your-
 * categories.md): marked when Share makes them, and the ones without the field (made before the
 * mark, or by an older app version), guessed once by markRoutineLists.
 */
import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import {
  createHabit,
  createItem,
  createList,
  createSection,
  markRoutineLists,
  updateHabit,
  updateList,
  updateSection,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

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
  return { a: await device(), device, server };
}

/** A list record as one from before the mark (or from an older app version): no `forRoutine` */
async function unmarked(engine: SyncEngine, id: string) {
  await engine.storage.modify([id], (r) => {
    if (r?.payload?.type !== 'list') return undefined;
    const { forRoutine: _, ...fields } = r.payload.fields;
    const { forRoutine: __, ...ts } = r.payload.ts ?? {};
    return { ...r, payload: { ...r.payload, fields, ts } };
  });
}

/** Has the list record the field at all (written, `false` too) */
const hasMark = async (engine: SyncEngine, id: string) => {
  const p = (await engine.storage.get(id))?.payload;
  return p?.type === 'list' && 'forRoutine' in p.fields;
};

/**
 * A list named `name` holding one routine of that name, as Share made them before the mark
 * (`old`: without the field)
 */
async function routineList(engine: SyncEngine, name: string, routine = name, old = true) {
  const list = await createList(engine, { name, order: 'a1' });
  if (old) await unmarked(engine, list);
  await createHabit(engine, { name: routine, order: 'a0', startDate: '2026-11-01' }, list);
  return list;
}

/** Shared with someone (as Share did; the server tells how many are in it) */
const shared = (server: FakeServer, ...ids: string[]) => {
  for (const id of ids) server.members.set(id, 2);
};

const listOf = async (engine: SyncEngine, id: string) =>
  project(await engine.storage.all(), { me: () => FAKE_USER_ID }).lists.find((l) => l.id === id);

describe('lists made for a routine', () => {
  it('a list made with the mark carries it, and a list without reads as an ordinary one', async () => {
    const { a } = await world();
    const marked = await createList(a, { name: 'Floss', order: 'a0', forRoutine: true });
    const plain = await createList(a, { name: 'Groceries', order: 'a1' });
    expect((await listOf(a, marked))?.forRoutine).toBe(true);
    expect((await listOf(a, plain))?.forRoutine).toBe(false);
    // Written either way: a list without it is one from before (or an older app version)
    expect(await hasMark(a, plain)).toBe(true);
  });

  it('marks the lists Share made before the mark, once, and the other devices see it', async () => {
    const { a, device, server } = await world();
    const floss = await routineList(a, 'Floss');
    shared(server, floss);
    await a.sync();
    expect(await markRoutineLists(a)).toBe(true);
    expect((await listOf(a, floss))?.forRoutine).toBe(true);
    // Done: nothing more to write.
    expect(await markRoutineLists(a)).toBe(false);
    await a.sync();
    const b = await device();
    await b.sync();
    expect((await listOf(b, floss))?.forRoutine).toBe(true);
  });

  it("leaves lists that aren't only a routine's alone", async () => {
    const { a, server } = await world();
    const other = await routineList(a, 'Run', 'Running');
    const tasks = await routineList(a, 'Gym');
    await createItem(a, tasks, { title: 'Bring a towel', order: 'a0' });
    const sections = await routineList(a, 'Read');
    await createSection(a, sections, { name: 'Books', order: 'a0' });
    const notes = await routineList(a, 'Walk');
    await updateList(a, notes, { description: 'Evenings' });
    const two = await routineList(a, 'Stretch');
    await createHabit(a, { name: 'Yoga', order: 'a1', startDate: '2026-11-01' }, two);
    const empty = await createList(a, { name: 'Empty', order: 'a2' });
    const area = await routineList(a, 'Health');
    await updateList(a, area, { kind: 'area' });
    const outer = await routineList(a, 'Garden');
    await createList(a, { name: 'Seeds', order: 'a3', parent: outer });
    const ids = [other, tasks, sections, notes, two, empty, area, outer];
    shared(server, ...ids);
    // Only a routine's, but shared with nobody: one the user made by hand
    const alone = await routineList(a, 'Reading');
    await a.sync();
    expect(await markRoutineLists(a)).toBe(false);
    for (const id of [...ids, alone]) expect((await listOf(a, id))?.forRoutine).toBe(false);
    // Guessed once: the shared ones carry `false` now, and aren't looked at again.
    for (const id of ids) expect(await hasMark(a, id)).toBe(true);
    // Unshared, not yet: Share's invitation may still be on its way.
    expect(await hasMark(a, alone)).toBe(false);
  });

  it("still finds a routine's list when what else was in it is in the trash", async () => {
    const { a, server } = await world();
    const deletedAt = new Date().toISOString();
    const list = await routineList(a, 'Floss');
    const section = await createSection(a, list, { name: 'Teeth', order: 'a0' });
    await updateSection(a, section, { deletedAt });
    const habit = { name: 'Rinse', order: 'a1', startDate: '2026-11-01' };
    const rinse = await createHabit(a, habit, list);
    await updateHabit(a, rinse, { deletedAt });
    const inside = await createList(a, { name: 'Shopping', order: 'a2', parent: list });
    await updateList(a, inside, { deletedAt });
    shared(server, list);
    await a.sync();
    expect(await markRoutineLists(a)).toBe(true);
    expect((await listOf(a, list))?.forRoutine).toBe(true);
  });

  it("never guesses for a list that has the field (false too), nor for someone else's", async () => {
    const { a, server } = await world();
    const theirs = await routineList(a, 'Walk');
    shared(server, theirs);
    server.roles.set(theirs, 'editor');
    // Made by this version: `forRoutine: false` written, though it looks like a routine's list
    const mine = await routineList(a, 'Floss', 'Floss', false);
    shared(server, mine);
    await a.sync();
    expect(await markRoutineLists(a)).toBe(false);
    expect((await listOf(a, mine))?.forRoutine).toBe(false);
    expect((await listOf(a, theirs))?.forRoutine).toBe(false);
    expect(await hasMark(a, theirs)).toBe(false);
  });

  it('writes nothing before the lists are known to be the user’s (no sync yet)', async () => {
    const { a } = await world();
    await routineList(a, 'Floss');
    expect(await markRoutineLists(a)).toBe(false);
  });
});
