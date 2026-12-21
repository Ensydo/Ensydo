// 3sjHeZGe (option D): a subtask in another section than its parent shows there; moving a task
// takes along the subtasks that are with it; and once, open subtasks get their parent's section
// where an old build wrote another one without showing it.
import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import { setFields, timeOf } from '@ensydo/kernel';
import {
  alignSubtaskSections,
  createItem,
  createList,
  createSection,
  deleteSection,
  SUBTASK_SECTIONS_SINCE,
  updateItem,
  updateItems,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

const HOUR = 3600_000;

async function world() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  // Before the change landed: what old builds wrote.
  const clock = { now: SUBTASK_SECTIONS_SINCE - 48 * HOUR };
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      clock: () => clock.now,
      historyHoldMs: 0,
    });
  const a = await device();
  const list = await createList(a, { name: 'Agents', order: 'a0' });
  const todo = await createSection(a, list, { name: 'Todo', order: 'a0' });
  const doing = await createSection(a, list, { name: 'Doing', order: 'a1' });
  const review = await createSection(a, list, { name: 'Review', order: 'a2' });
  const add = (title: string, values: { section?: string | null; parent?: string } = {}) =>
    createItem(a, list, { title, order: 'a0', ...values });
  return { server, a, device, clock, list, todo, doing, review, add };
}

const sectionOf = async (engine: SyncEngine, id: string) => {
  const p = (await engine.storage.get(id))?.payload;
  return p?.type === 'item' ? (p.fields.section ?? null) : 'missing';
};

describe('moving a task to another section', () => {
  it('takes along the subtasks with it, theirs with them, and the completed ones', async () => {
    const { a, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: todo });
    const kid = await add('Installer', { section: todo, parent });
    const grandkid = await add('Signing', { section: todo, parent: kid });
    const done = await add('Icon', { section: review, parent });
    await updateItem(a, done, { completedAt: '2026-11-01T10:00:00Z' });
    const away = await add('Store page', { section: review, parent });
    const underAway = await add('Screenshots', { section: review, parent: away });

    await updateItem(a, parent, { section: doing });

    expect(await sectionOf(a, parent)).toBe(doing);
    expect(await sectionOf(a, kid)).toBe(doing);
    expect(await sectionOf(a, grandkid)).toBe(doing);
    // Completed ones show under it: along, and still completed.
    expect(await sectionOf(a, done)).toBe(doing);
    const p = (await a.storage.get(done))?.payload;
    expect(p?.type === 'item' && p.fields.completedAt).toBe('2026-11-01T10:00:00Z');
    // In another section: where they are, and what's under them too.
    expect(await sectionOf(a, away)).toBe(review);
    expect(await sectionOf(a, underAway)).toBe(review);
  });

  it('leaves a subtask the same write moves elsewhere where that puts it', async () => {
    const { a, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: todo });
    const kid = await add('Installer', { section: todo, parent });
    await updateItems(a, [
      { id: parent, changes: { section: doing } },
      { id: kid, changes: { section: review } },
    ]);
    expect(await sectionOf(a, kid)).toBe(review);
  });

  it('moves a subtask alone: it stays a subtask, in its own section', async () => {
    const { a, todo, review, add } = await world();
    const parent = await add('Desktop app', { section: todo });
    const kid = await add('Installer', { section: todo, parent });
    await updateItem(a, kid, { section: review });
    const view = project(await a.storage.all());
    expect(view.tasks.get(kid)).toMatchObject({ parent, section: review });
    expect(view.tasks.get(parent)?.section).toBe(todo);
  });

  it('takes along a subtask with no section from a task in a deleted one (both show in none)', async () => {
    const { a, list, doing, add } = await world();
    const gone = await createSection(a, list, { name: 'Later', order: 'a3' });
    const parent = await add('Desktop app', { section: gone });
    const kid = await add('Installer', { parent });
    await deleteSection(a, gone);
    await updateItem(a, parent, { section: doing });
    expect(await sectionOf(a, kid)).toBe(doing);
  });
});

describe('subtasks into their parent’s section, once', () => {
  it('gives open subtasks of open tasks their parent’s section, with what is under them', async () => {
    const { a, clock, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: doing });
    // Moved alone by an old build (shown under the parent all the same), and never set at all.
    const kid = await add('Installer', { section: todo, parent });
    const unset = await add('Updater', { parent });
    const grandkid = await add('Signing', { section: todo, parent: kid });
    // Done ones stay as they are, and so do the open ones of a done task.
    const doneKid = await add('Icon', { section: review, parent });
    await updateItem(a, doneKid, { completedAt: '2026-11-01T10:00:00Z' });
    const doneParent = await add('Old app', { section: doing });
    const ofDone = await add('Leftover', { section: todo, parent: doneParent });
    await updateItem(a, doneParent, { completedAt: '2026-11-01T10:00:00Z' });

    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    expect(await alignSubtaskSections(a)).toBe(3);
    expect(await sectionOf(a, kid)).toBe(doing);
    expect(await sectionOf(a, unset)).toBe(doing);
    expect(await sectionOf(a, grandkid)).toBe(doing);
    expect(await sectionOf(a, doneKid)).toBe(review);
    expect(await sectionOf(a, ofDone)).toBe(todo);
    // Nothing more to do, however often it runs.
    expect(await alignSubtaskSections(a)).toBe(0);
  });

  it('never moves a subtask put into its section since', async () => {
    const { a, clock, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: todo });
    const kid = await add('Installer', { section: todo, parent });
    const withKid = await add('Signing', { section: todo, parent: kid });
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    await updateItem(a, kid, { section: review });
    await updateItem(a, parent, { section: doing });
    clock.now += HOUR;
    expect(await alignSubtaskSections(a)).toBe(0);
    expect(await sectionOf(a, kid)).toBe(review);
    expect(await sectionOf(a, withKid)).toBe(review);
  });

  it('follows a parent an old build moved without its subtasks, until one is moved since', async () => {
    const { a, clock, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: todo });
    const kid = await add('Installer', { section: todo, parent });
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    // An old tab: the parent alone (its write is a plain field change, no subtasks along).
    const r = (await a.storage.get(parent))!;
    await a.write({ spaceId: r.spaceId, id: parent, keyId: r.keyId }, (cur) => {
      if (cur?.type !== 'item') throw new Error('No item');
      return setFields(cur, { section: doing }, a.editClock());
    });
    expect(await sectionOf(a, kid)).toBe(todo);
    expect(await alignSubtaskSections(a)).toBe(1);
    expect(await sectionOf(a, kid)).toBe(doing);
    // Its value still dates from before: it goes on following the old builds' moves.
    const stored = (await a.storage.get(kid))!.payload!;
    expect(stored.type === 'item' && timeOf(stored, 'section') < a.now()).toBe(true);
    await updateItem(a, kid, { section: review });
    expect(await alignSubtaskSections(a)).toBe(0);
    expect(await sectionOf(a, kid)).toBe(review);
  });

  it('loses to a move made since on another device, even run on stale data', async () => {
    const { a, device, clock, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: doing });
    const kid = await add('Installer', { section: todo, parent });
    await a.sync();
    const b = await device();
    await b.sync();
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    // A, updated: the subtask into Review on purpose. B hasn't heard of it yet and aligns.
    await updateItem(a, kid, { section: review });
    await a.sync();
    clock.now += HOUR;
    expect(await alignSubtaskSections(b)).toBe(1);
    expect(await sectionOf(b, kid)).toBe(doing);
    await b.sync();
    await a.sync();
    expect(await sectionOf(a, kid)).toBe(review);
    expect(await sectionOf(b, kid)).toBe(review);
    // And neither moves it again.
    expect(await alignSubtaskSections(a)).toBe(0);
    expect(await alignSubtaskSections(b)).toBe(0);
  });

  it('two devices aligning at once agree', async () => {
    const { a, device, clock, todo, doing, add } = await world();
    const parent = await add('Desktop app', { section: doing });
    const kid = await add('Installer', { section: todo, parent });
    await a.sync();
    const b = await device();
    await b.sync();
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    expect(await alignSubtaskSections(a)).toBe(1);
    expect(await alignSubtaskSections(b)).toBe(1);
    await a.sync();
    await b.sync();
    await a.sync();
    expect(await sectionOf(a, kid)).toBe(doing);
    expect(await sectionOf(b, kid)).toBe(doing);
    expect(await alignSubtaskSections(a)).toBe(0);
    expect(await alignSubtaskSections(b)).toBe(0);
  });

  it('writes nothing into the activity history (nobody moved them)', async () => {
    const { a, clock, todo, doing, review, add } = await world();
    const parent = await add('Desktop app', { section: doing });
    const kid = await add('Installer', { section: todo, parent });
    const moved = await add('Store page', { section: todo });
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    const sectionEntries = async () => {
      await a.historyWritten();
      return (await a.storage.all()).flatMap((r) =>
        r.payload?.type === 'log'
          ? r.payload.entries.filter((e) => e.k === 'set' && e.f === 'section')
          : [],
      );
    };
    // A move someone makes is in it (so this would see one).
    await updateItem(a, moved, { section: review });
    expect((await sectionEntries()).map((e) => e.item)).toEqual([moved]);
    expect(await alignSubtaskSections(a)).toBe(1);
    expect(await sectionOf(a, kid)).toBe(doing);
    expect((await sectionEntries()).map((e) => e.item)).toEqual([moved]);
  });

  it('leaves lists this user may only read', async () => {
    const { server, a, clock, list, todo, doing, add } = await world();
    const parent = await add('Desktop app', { section: doing });
    const kid = await add('Installer', { section: todo, parent });
    await a.sync();
    server.roles.set(list, 'viewer');
    await a.sync();
    expect((await a.spaces()).find((s) => s.id === list)?.role).toBe('viewer');
    clock.now = SUBTASK_SECTIONS_SINCE + HOUR;
    expect(await alignSubtaskSections(a)).toBe(0);
    expect(await sectionOf(a, kid)).toBe(todo);
  });
});
