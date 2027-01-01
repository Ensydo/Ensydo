import 'fake-indexeddb/auto';
import type { SyncEngine } from '@ensydo/kernel';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CommentEdit } from './comment-drafts';
import { sealed } from './sealed-store';
import { EnsydoDb } from './storage';

vi.mock('./app.svelte', () => ({ app: { db: null } }));
const { halfWritten } = await import('./half-written');

let db: EnsydoDb;
/** What's here: a task `t` with a comment `c`, and `new`, which was `old` before it was moved */
const records: Record<string, { type: string; fields: { formerIds?: string[] } }> = {
  t: { type: 'item', fields: {} },
  c: { type: 'comment', fields: {} },
  new: { type: 'item', fields: { formerIds: ['old'] } },
};
const engine = {
  storage: {
    get: (id: string) => Promise.resolve(records[id] && { id, payload: records[id] }),
    all: () => Promise.resolve(Object.entries(records).map(([id, payload]) => ({ id, payload }))),
  },
} as unknown as SyncEngine;
const put = (key: string, draft: unknown, files: never[] = []) =>
  sealed(db).drafts.put({ key, draft, files, at: 1 });
const empty = { title: ' ', body: '', lines: {}, listId: 't', someday: true };
const edit = (over: Partial<CommentEdit>) => ({
  taskId: 't',
  id: 'c',
  was: 'Milk',
  text: 'Oat milk',
  ...over,
});

beforeEach(() => void (db = new EnsydoDb(`half-${Math.random()}`)));
afterEach(() => db.delete());

it.each([
  ['a new task', 'new', { ...empty, title: 'Invoice' }],
  ['a new task’s checklist', 'new', { ...empty, lines: { a: { text: 'Milk' } } }],
  ['a new task’s files', 'new:files', null],
  ['a comment', 'comment:t', 'Oat milk'],
  ['a comment of a task moved since', 'comment:old', 'Oat milk'],
  ['a comment’s edit', 'comment-edit:t:c', edit({})],
])('%s written and not added is found (tCnzQpJp)', async (_, key, draft) => {
  expect(await halfWritten(db, engine)).toBe(false);
  await put(key, draft);
  expect(await halfWritten(db, engine)).toBe(true);
});

it('leaves out empty ones, those of something gone and files waiting for the server (tCnzQpJp)', async () => {
  await put('new', empty);
  await put('comment:t', ' \n');
  await put('comment:gone', 'Oat milk');
  await put('comment-edit:t:gone', edit({ id: 'gone' }));
  await put('comment-edit:t:c', edit({ text: 'Milk' }));
  await put('file:t:1', null);
  expect(await halfWritten(db, engine)).toBe(false);
  expect(await halfWritten(null, null)).toBe(false);
});

it('counts a kept one that can’t be read (tCnzQpJp)', async () => {
  const damage = (key: string) => db.drafts.put({ key, s: new Uint8Array(40) } as never);
  await damage('file:t:1');
  expect(await halfWritten(db, engine)).toBe(false);
  for (const key of ['new', 'comment:t', 'comment-edit:t:c']) {
    await damage(key);
    expect(await halfWritten(db, engine), key).toBe(true);
    expect(await halfWritten(db, null), key).toBe(true);
    await db.drafts.delete(key);
  }
  expect(await halfWritten(db, engine)).toBe(false);
});

it('counts when the keys, or the records they belong to, can’t be read (tCnzQpJp)', async () => {
  const fails = () => Promise.reject(new Error('disk'));
  const only = (over: object) => ({ storage: { ...engine.storage, ...over } }) as never;
  await put('comment:gone', 'Oat milk');
  expect(await halfWritten(db, engine)).toBe(false);
  expect(await halfWritten(db, only({ get: fails }))).toBe(true);
  expect(await halfWritten(db, only({ all: fails }))).toBe(true);
  await db.drafts.clear();
  vi.spyOn(sealed(db).drafts, 'primaryKeys').mockImplementation(fails);
  expect(await halfWritten(db, engine)).toBe(true);
});
