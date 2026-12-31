import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { linkCode, ViewBuilder, type LocalRecord } from '@ensydo/kernel';
import { mentionedIn, mentionsEntry, mentionsOf, readMentions } from './mentioned-in.svelte';

const A = '00000000-0000-4000-8000-000000000001';
const L = 's'; // a list's id is its space's
const t = '2026-12-31T00:00:00.000Z-0000-a';
const list = {
  id: L,
  spaceId: 's',
  payload: { schema: 4, type: 'list', t, fields: { name: 'Home', order: 'a', inbox: true } },
} as unknown as LocalRecord;
const task = (id: string, fields: object) =>
  ({
    id,
    spaceId: 's',
    payload: {
      schema: 4,
      type: 'item',
      t,
      fields: { kind: 'task', listId: L, order: 'a', ...fields },
    },
  }) as unknown as LocalRecord;
const now = (fn: () => void) => {
  fn();
  return () => {};
};

beforeEach(() => vi.stubGlobal('location', { origin: 'https://ensydo.example' }));
afterEach(() => {
  mentionedIn.read = false;
  mentionedIn.task = null;
  vi.unstubAllGlobals();
});

test('the entry shows once the links are read and only when something links to the task', () => {
  const url = `https://ensydo.example/t/${linkCode(A)}`;
  const builder = new ViewBuilder();
  const { links } = builder.update([
    list,
    task(A, { title: 'Worktop' }),
    task('b', { title: 'Order it', body: `for ${url}` }),
  ]);
  expect(mentionsOf(links, A)).toEqual([]);
  readMentions(links, now);
  expect(mentionsOf(links, A)).toEqual(['b']);
  expect(mentionsEntry(links, { id: 'b' })).toBeUndefined();
  const entry = mentionsEntry(links, { id: A })!;
  expect(entry.count).toBe(1);
  entry.open();
  expect(mentionedIn.task).toBe(A);

  // The view keeps them up to date: another one comes, the first one's link goes.
  const next = builder.update([
    task('b', { title: 'Order it', body: '' }),
    task('c', { title: `About ${url}` }),
  ]);
  expect(mentionsOf(next.links, A)).toEqual(['c']);
});

test('reads in pieces, each when it may, until called off', () => {
  const waiting: (() => void)[] = [];
  const cancelled = vi.fn();
  const later = (fn: () => void) => {
    waiting.push(fn);
    return cancelled;
  };
  let pieces = 0;
  const stop = readMentions({ readMentions: () => ++pieces === 3 }, later);
  waiting.shift()!();
  expect(mentionedIn.read).toBe(false);
  waiting.shift()!();
  waiting.shift()!();
  expect(mentionedIn.read).toBe(true);
  expect(waiting).toEqual([]);
  stop();
  expect(cancelled).toHaveBeenCalled();
});
