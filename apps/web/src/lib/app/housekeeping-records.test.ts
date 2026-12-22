import {
  alignSubtaskSections,
  createItem,
  createList,
  createSection,
  generateKey,
  MemoryStorage,
  SUBTASK_SECTIONS_SINCE,
  SyncEngine,
  updateItem,
  type LocalRecord,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { FAKE_USER_ID, FakeServer } from '../../../../../packages/test-support/src/fake-server';
import { habitRecords, misplacedSubtasks } from './housekeeping-records';

async function world(now = SUBTASK_SECTIONS_SINCE - 48 * 3600_000) {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
    clock: () => now,
    historyHoldMs: 0,
  });
  const list = await createList(engine, { name: 'Agents', order: 'a0' });
  const sections = [
    null,
    await createSection(engine, list, { name: 'Todo', order: 'a0' }),
    await createSection(engine, list, { name: 'Doing', order: 'a1' }),
  ];
  const add = (title: string, section: string | null, parent?: string) =>
    createItem(engine, list, { title, order: 'a0', section, ...(parent ? { parent } : {}) });
  return { engine, sections, add };
}
const ids = (records: LocalRecord[]) =>
  records.filter((r) => r.payload?.type === 'item').map((r) => r.id);

describe('misplacedSubtasks', () => {
  it('is empty while every open subtask is in its parent’s section', async () => {
    const { engine, sections, add } = await world();
    const parent = await add('App', sections[1]!);
    await add('Icon', sections[1]!, parent);
    await add('Other', sections[2]!);
    // A done one elsewhere stays where it is.
    const done = await add('Done', sections[2]!, parent);
    await updateItem(engine, done, { completedAt: '2026-11-01T10:00:00Z' });
    expect(misplacedSubtasks(await engine.storage.all())).toEqual([]);
  });

  it('has the whole tree of a misplaced one, with the sections, and no other task', async () => {
    const { engine, sections, add } = await world();
    const top = await add('App', sections[1]!);
    const kid = await add('Installer', sections[1]!, top);
    const under = await add('Signing', sections[2]!, kid);
    const deep = await add('Key', sections[2]!, under);
    const fine = await add('Site', sections[1]!);
    await add('Text', sections[1]!, fine);
    const got = misplacedSubtasks(await engine.storage.all());
    expect(ids(got).sort()).toEqual([top, kid, under, deep].sort());
    expect(got.filter((r) => r.payload?.type === 'section')).toHaveLength(2);
  });

  it('ends with tasks that are each other’s parents', () => {
    const task = (id: string, parent: string, section: string) =>
      ({
        id,
        spaceId: 'l',
        payload: { type: 'item', fields: { parent, section } },
      }) as unknown as LocalRecord;
    const loop = [
      task('a', 'b', 'x'),
      task('b', 'c', 'y'),
      task('c', 'a', 'x'),
      task('d', 'd', 'x'),
    ];
    expect(ids(misplacedSubtasks(loop))).toEqual(['a', 'b', 'c']);
  });

  it('comes to the same as every record handed over (random trees)', async () => {
    let seed = 5;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    let moved = 0;
    for (let round = 0; round < 12; round++) {
      const { engine, sections, add } = await world();
      const made: string[] = [];
      for (let i = 0; i < 14; i++) {
        const parent = made.length && rand(3) ? made[rand(made.length)] : undefined;
        made.push(await add(`${i}`, sections[rand(3)]!, parent));
      }
      for (const id of made)
        if (!rand(6)) await updateItem(engine, id, { completedAt: '2026-11-01T10:00:00Z' });
      const all = await engine.storage.all();
      const some = misplacedSubtasks(all);
      const sectionsNow = async () =>
        (await engine.storage.getMany(made)).map((r) =>
          r?.payload?.type === 'item' ? (r.payload.fields.section ?? null) : 'missing',
        );
      const n = some.length ? await alignSubtaskSections(engine, some) : 0;
      moved += n;
      // With every record, as before: nothing is left to do after it.
      const after = await sectionsNow();
      expect(await alignSubtaskSections(engine, await engine.storage.all()), `round ${round}`).toBe(
        0,
      );
      expect(await sectionsNow()).toEqual(after);
    }
    expect(moved).toBeGreaterThan(20);
  });
});

describe('habitRecords', () => {
  it('has only the habits', () => {
    const r = (type: string | null) => ({ payload: type && { type } }) as unknown as LocalRecord;
    const habit = r('habit');
    expect(habitRecords([r('item'), habit, r(null), r('habitLog')])).toEqual([habit]);
  });
});
