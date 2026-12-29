import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import { newIdNow } from '@ensydo/kernel';
import {
  completeChanges,
  completeItem,
  skipChanges,
  skipItem,
  commentPayload,
  createComment,
  createItem,
  createList,
  createSection,
  itemPayload,
  sectionPayload,
  newRecord,
  sameShown,
  updateChecklist,
  updateItem,
  updateList,
  updateSection,
  withShownFields,
} from '@ensydo/kernel';
import type { ItemValues } from '../src/types/repo';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import type { LocalRecord } from '../src/types/sync/storage';

const engine = async () =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });

async function setUp() {
  const e = await engine();
  const list = await createList(e, { name: 'List', order: 'a1' });
  const section = await createSection(e, list, { name: 'Later', order: 'a1' });
  const task = await createItem(e, list, {
    title: 'Task',
    order: 'a1',
    tags: ['home'],
    assignee: 'someone',
  });
  const get = async (id: string) => (await e.storage.get(id))!;
  return { e, list, section, task, get };
}

// What an edit shows at once (worked out in memory) is what its write stores (gMAtEoIl): the
// read-back after it changes nothing on screen.
describe('withShownFields', () => {
  const cases: [string, Partial<ItemValues>][] = [
    ['priority', { priority: 3 }],
    ['flag and pin', { flagged: true, pinned: true }],
    ['a date', { start: { date: '2026-11-20' }, someday: false }],
    ['a date with its time and reminders', { start: { date: '2026-11-20', time: '09:30' } }],
    ['tags', { tags: ['home', 'work'] }],
    ['no tags', { tags: [] }],
    ['assignee (who assigned too)', { assignee: FAKE_USER_ID }],
    ['unassigned', { assignee: null }],
    ['done (who completed too)', { completedAt: '2026-11-17T10:00:00.000Z' }],
    ['a title and section', { title: 'Renamed', section: 'x', order: 'a5' }],
    ['repeat with its end, split as the write splits it', { repeat: { freq: 'daily', left: 3 } }],
    ['trashed', { deletedAt: '2026-11-17T10:00:00.000Z' }],
  ] as [string, Partial<ItemValues>][];
  it.each(cases)('an item: %s', async (_, changes) => {
    const { e, task, get } = await setUp();
    const before = await get(task);
    const shown = withShownFields(before, { fields: changes }, e.personalSpace);
    await updateItem(e, task, changes);
    const stored = await get(task);
    expect(sameShown(shown, stored)).toBe(true);
    expect(sameShown(before, stored)).toBe(false);
  });

  it('reopening a won’t-do task is no longer won’t do, as stored', async () => {
    const { e, task, get } = await setUp();
    await updateItem(e, task, { completedAt: '2026-11-17T10:00:00.000Z', cancelled: true });
    const before = await get(task);
    const shown = withShownFields(before, { fields: { completedAt: null } }, e.personalSpace);
    await updateItem(e, task, { completedAt: null });
    expect(sameShown(shown, await get(task))).toBe(true);
    expect(shown.payload?.type === 'item' && shown.payload.fields.cancelled).toBeFalsy();
  });

  it('a section and a list, renamed', async () => {
    const { e, list, section, get } = await setUp();
    const s = withShownFields(await get(section), { fields: { name: 'Soon' } }, e.personalSpace);
    await updateSection(e, section, { name: 'Soon' });
    expect(sameShown(s, await get(section))).toBe(true);
    const l = withShownFields(await get(list), { fields: { color: 'red' } }, e.personalSpace);
    await updateList(e, list, { color: 'red' });
    expect(sameShown(l, await get(list))).toBe(true);
  });

  it('a change to a value it has already shows as stored: the same', async () => {
    const { e, task, get } = await setUp();
    const before = await get(task);
    const shown = withShownFields(before, { fields: { tags: ['home'] } }, e.personalSpace);
    expect(sameShown(shown, before)).toBe(true);
  });

  it('moved: in the other list', async () => {
    const { e, task, get } = await setUp();
    const shown = withShownFields(
      await get(task),
      { fields: {}, spaceId: 'other' },
      e.personalSpace,
    );
    expect(shown.spaceId).toBe('other');
  });

  it('leaves a record without fields as it is', () => {
    const key = newRecord({ id: 'k', spaceId: 'p', keyId: 'master' }, {
      type: 'key',
      schema: 1,
      spaceId: 's',
      version: 1,
      key: 'x',
      t: '',
    } as unknown as LocalRecord['payload'] & object);
    expect(withShownFields(key, { fields: { name: 'x' } }, 'me')).toBe(key);
  });
});

describe('sameShown', () => {
  const r = (fields: object, t = 'a', spaceId = 's'): LocalRecord =>
    newRecord({ id: 'r', spaceId, keyId: 'k' }, {
      type: 'section',
      schema: 1,
      t,
      fields,
    } as unknown as LocalRecord['payload'] & object);
  it('leaves times out, nothing else', () => {
    expect(sameShown(r({ name: 'A', order: 'a' }, 'x'), r({ name: 'A', order: 'a' }, 'y'))).toBe(
      true,
    );
    expect(sameShown(r({ name: 'A', order: 'a' }), r({ name: 'B', order: 'a' }))).toBe(false);
    expect(sameShown(r({ name: 'A', order: 'a' }), r({ name: 'A' }))).toBe(false);
    expect(sameShown(r({ name: 'A' }), r({ name: 'A' }, 'a', 'other'))).toBe(false);
    expect(sameShown(r({ list: ['a', 'b'] }), r({ list: ['a'] }))).toBe(false);
    expect(sameShown(undefined, r({}))).toBe(false);
    expect(sameShown(undefined, undefined)).toBe(true);
  });
});

// A new record made in memory (an ID chosen ahead, the create's own payload function) shows as the
// one the create stores.
describe('new records', () => {
  it('a task, a section and a comment', async () => {
    const { e, list, task, get } = await setUp();
    const ref = (id: string, spaceId = list) => ({ id, spaceId, keyId: '' });
    const values = { title: 'New', order: 'a9', priority: 2, assignee: FAKE_USER_ID };
    const itemId = newIdNow()!;
    const item = newRecord(ref(itemId), itemPayload(e.personalSpace, values, ''));
    await createItem(e, list, values, itemId);
    expect(sameShown(item, await get(itemId))).toBe(true);

    const sectionId = newIdNow()!;
    const section = newRecord(ref(sectionId), sectionPayload({ name: 'Soon', order: 'a2' }, ''));
    await createSection(e, list, { name: 'Soon', order: 'a2' }, sectionId);
    expect(sameShown(section, await get(sectionId))).toBe(true);

    const commentId = newIdNow()!;
    const createdAt = '2026-11-17T10:00:00.000Z';
    const fields = { item: task, body: 'Hi', author: FAKE_USER_ID, createdAt };
    const comment = newRecord(ref(commentId), commentPayload(fields, ''));
    await createComment(e, task, { body: 'Hi', author: FAKE_USER_ID, createdAt, id: commentId });
    expect(sameShown(comment, await get(commentId))).toBe(true);
  });

  it('IDs chosen now are fresh v4 UUIDs once libsodium is loaded', async () => {
    await engine();
    const [a, b] = [newIdNow(), newIdNow()];
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('completing and skipping', () => {
  const now = new Date('2026-11-17T10:00:00.000Z');
  it.each([
    ['done', false],
    ["won't do", true],
  ])('a task closed for good: %s', async (_, cancelled) => {
    const { e, task, get } = await setUp();
    const before = await get(task);
    const shown = withShownFields(
      before,
      { fields: (f) => completeChanges(f, now, cancelled).changes },
      e.personalSpace,
    );
    expect(await completeItem(e, task, now, cancelled)).toBeNull();
    expect(sameShown(shown, await get(task))).toBe(true);
  });

  it('a repeating task moves on as completeItem moves it (its copy aside), checklist unticked', async () => {
    const { e, list, get } = await setUp();
    const id = await createItem(e, list, {
      title: 'Water',
      order: 'a2',
      start: { date: '2026-11-17', time: null },
      deadline: { date: '2026-11-18', time: null },
      repeat: { freq: 'daily', interval: 1 } as ItemValues['repeat'],
    });
    await updateChecklist(e, id, { l1: { text: 'Can', order: 'a', done: now.toISOString() } });
    const before = await get(id);
    const { copy } = completeChanges(
      before.payload!.type === 'item' ? before.payload.fields : ({} as never),
      now,
    );
    expect(copy).toBe(true);
    const shown = withShownFields(
      before,
      { fields: (f) => completeChanges(f, now).changes },
      e.personalSpace,
    );
    expect(await completeItem(e, id, now)).not.toBeNull();
    expect(sameShown(shown, await get(id))).toBe(true);
    expect(sameShown(before, await get(id))).toBe(false);

    const skipped = withShownFields(
      await get(id),
      { fields: (f) => skipChanges(f, now)! },
      e.personalSpace,
    );
    expect(await skipItem(e, id, now)).toBe(true);
    expect(sameShown(skipped, await get(id))).toBe(true);
  });

  it('the done copy of a repeating task stays where it was and says whose it was', async () => {
    const { e, list, get } = await setUp();
    const section = await createSection(e, list, { name: 'Garden', order: 'a0' });
    const was = {
      title: 'Water',
      section,
      checklistMode: true,
      assignee: 'ann',
      assignedBy: 'ben',
      createdBy: 'ben',
      snoozedUntil: '2026-11-17T11:00:00.000Z',
    } as const;
    const id = await createItem(e, list, {
      ...was,
      order: 'a2',
      start: { date: '2026-11-17', time: null },
      repeat: { freq: 'daily', interval: 1 } as ItemValues['repeat'],
    } as ItemValues);
    const { snoozedUntil: _, ...kept } = was;
    const copy = await completeItem(e, id, now);
    expect((await get(copy!)).payload?.fields).toMatchObject({
      ...kept,
      completedBy: FAKE_USER_ID,
    });
    // The next one reminds again when it's due.
    const next = (await get(id)).payload?.fields as Partial<ItemValues>;
    expect(next).toMatchObject(kept);
    expect(next.snoozedUntil ?? null).toBeNull();
  });

  it('no next occurrence: nothing to skip', async () => {
    const { e, task, get } = await setUp();
    const f = (await get(task)).payload;
    expect(skipChanges(f?.type === 'item' ? f.fields : ({} as never), now)).toBeNull();
    expect(await skipItem(e, task, now)).toBe(false);
  });
});
