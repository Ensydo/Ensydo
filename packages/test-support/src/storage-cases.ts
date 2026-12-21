// What every StorageAdapter must do with cold records (core's MemoryStorage, the web's Dexie,
// the CLI's SQLite), run by each one's tests.
import { expect } from 'vitest';
import { coldCutoff, readHot } from '@ensydo/kernel';
import type { LocalRecord, StorageAdapter } from '@ensydo/kernel';
import { currentTime } from '@ensydo/kernel/host';

const DAY = 24 * 60 * 60 * 1000;

function record(id: string, spaceId: string, fields: Record<string, unknown> | null): LocalRecord {
  const payload = fields && {
    type: fields.name !== undefined ? 'list' : 'item',
    schema: 4,
    ts: {},
    fields,
  };
  return {
    id,
    spaceId,
    keyId: 'k',
    payload: payload as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

/** Stores a small account with hot and cold records and checks every cold read on it. */
export async function checkColdReads(storage: StorageAdapter, now = currentTime()) {
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  const cutoff = coldCutoff(now);
  const item = (f: Record<string, unknown>) => ({ title: 't', order: 'a0', ...f });
  const records = [
    record('L', 'L', { name: 'List' }),
    record('open', 'L', item({ completedAt: null })),
    record('recent', 'L', item({ completedAt: ago(3) })),
    record('old', 'L', item({ completedAt: ago(60) })),
    // A done subtask of an open task shows under it: read with it.
    record('oldChild', 'L', item({ completedAt: ago(60), parent: 'open' })),
    // An open subtask of a long-done task shows under it: its parent is read too.
    record('openChild', 'L', item({ parent: 'oldParent' })),
    record('oldParent', 'L', item({ completedAt: ago(90) })),
    record('elsewhere', 'M', item({ completedAt: ago(45) })),
    // Not decrypted yet: never cold.
    record('locked', 'M', null),
  ];
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  const ids = (rs: (LocalRecord | undefined)[]) => rs.map((r) => r?.id).sort();
  expect(ids(await storage.hot(cutoff))).toEqual(['L', 'locked', 'open', 'openChild', 'recent']);
  expect(ids(await storage.cold(cutoff))).toEqual(['elsewhere', 'old', 'oldChild', 'oldParent']);
  expect(ids(await storage.cold(cutoff, 'L'))).toEqual(['old', 'oldChild', 'oldParent']);
  expect(await storage.coldCount(cutoff, 'L')).toBe(3);
  expect(await storage.coldCount(cutoff, 'none')).toBe(0);
  expect(await storage.coldCount(cutoff)).toBe(4);
  expect(ids(await storage.coldChildren(cutoff, ['open', 'recent']))).toEqual(['oldChild']);
  expect((await storage.getMany(['old', 'missing', 'L'])).map((r) => r?.id)).toEqual([
    'old',
    undefined,
    'L',
  ]);
  expect(ids(await readHot(storage, cutoff))).toEqual(
    ['L', 'locked', 'oldChild', 'oldParent', 'open', 'openChild', 'recent'].sort(),
  );
  // Reopened (by any client, an old one too): hot at once.
  await storage.modify(['old'], (cur) =>
    cur?.payload?.type === 'item'
      ? {
          ...cur,
          payload: { ...cur.payload, fields: { ...cur.payload.fields, completedAt: null } },
        }
      : undefined,
  );
  expect(ids(await storage.hot(cutoff))).toContain('old');
  expect(await storage.coldCount(cutoff, 'L')).toBe(2);
}

/**
 * Tasks completed on the cutoff's own day, a moment before and after it: cold and hot as the
 * exact times say (sealed storage indexes only the day and opens that day's records to tell).
 */
export async function checkColdCutoffDay(storage: StorageAdapter, now = currentTime()) {
  const cutoff = coldCutoff(now);
  const at = (ms: number) => new Date(Date.parse(cutoff) + ms).toISOString();
  // The same day as the cutoff, unless the cutoff is within a second of midnight
  const same =
    at(0).slice(0, 10) === at(-1000).slice(0, 10) && at(0).slice(0, 10) === at(1000).slice(0, 10);
  if (!same) return checkColdCutoffDay(storage, now + 5000);
  const item = (f: Record<string, unknown>) => ({ title: 't', order: 'a0', ...f });
  const records = [
    record('P', 'S', item({ completedAt: null })),
    record('justBefore', 'S', item({ completedAt: at(-1000), parent: 'P' })),
    record('justAfter', 'S', item({ completedAt: at(1000), parent: 'P' })),
  ];
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  const ids = (rs: (LocalRecord | undefined)[]) => rs.map((r) => r?.id).sort();
  expect(ids(await storage.hot(cutoff))).toEqual(['P', 'justAfter']);
  expect(ids(await storage.cold(cutoff))).toEqual(['justBefore']);
  expect(ids(await storage.cold(cutoff, 'S'))).toEqual(['justBefore']);
  expect(await storage.coldCount(cutoff)).toBe(1);
  expect(await storage.coldCount(cutoff, 'S')).toBe(1);
  expect(ids(await storage.coldChildren(cutoff, ['P']))).toEqual(['justBefore']);
}

/** removeUnchanged deletes only records still at the rev given, and names the others. */
export async function checkRemoveUnchanged(storage: StorageAdapter) {
  const records = ['a', 'b', 'c'].map((id) => record(id, 'L', { title: id, order: 'a0' }));
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  await storage.modify(['b'], (cur) => cur && { ...cur, rev: 2, dirty: true });
  const changed = await storage.removeUnchanged(
    new Map([
      ['a', 1],
      ['b', 1],
      ['missing', 1],
    ]),
  );
  expect(changed).toEqual(['b']);
  expect((await storage.getMany(['a', 'b', 'c'])).map((r) => r?.id)).toEqual([undefined, 'b', 'c']);
}

/**
 * childrenOf finds the subtasks and comments of the tasks asked for (deleted ones too, in any
 * space), and nothing else.
 */
export async function checkChildrenOf(storage: StorageAdapter) {
  const item = (f: Record<string, unknown>) => ({ title: 't', order: 'a0', ...f });
  const comment = (id: string, spaceId: string, task: string): LocalRecord => ({
    ...record(id, spaceId, null),
    payload: {
      type: 'comment',
      schema: 4,
      ts: {},
      fields: { item: task, body: 'b', author: 'u', createdAt: '2026-01-01T00:00:00Z' },
    } as unknown as LocalRecord['payload'],
  });
  const records = [
    record('P', 'L', item({})),
    record('Q', 'M', item({})),
    record('kid', 'L', item({ parent: 'P' })),
    record('gone', 'L', item({ parent: 'P', deletedAt: '2026-01-01T00:00:00Z' })),
    record('grandkid', 'L', item({ parent: 'kid' })),
    record('qKid', 'M', item({ parent: 'Q' })),
    record('other', 'L', item({ parent: 'R' })),
    record('top', 'L', item({})),
    comment('cP', 'L', 'P'),
    comment('cQ', 'M', 'Q'),
    comment('cKid', 'L', 'kid'),
  ];
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  const ids = async (parents: string[]) =>
    (await storage.childrenOf(parents)).map((r) => r.id).sort();
  expect(await ids(['P', 'Q'])).toEqual(['cP', 'cQ', 'gone', 'kid', 'qKid']);
  expect(await ids(['kid'])).toEqual(['cKid', 'grandkid']);
  expect(await ids(['top'])).toEqual([]);
  expect(await ids([])).toEqual([]);
}

/**
 * The narrow reads of adding a task from outside a list (quick add, the widget, the share
 * sheet; boJce3yp): the lists' own records, and a list's hot records without what's read later.
 */
export async function checkQuickAddReads(storage: StorageAdapter, now = currentTime()) {
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  const cutoff = coldCutoff(now);
  const item = (f: Record<string, unknown>) => ({ title: 't', order: 'a0', ...f });
  const comment = record('c-open', 'L', null);
  comment.payload = {
    type: 'comment',
    schema: 4,
    ts: {},
    fields: { item: 'open', body: 'b', author: 'u', createdAt: ago(1) },
  } as unknown as LocalRecord['payload'];
  const log = record('history', 'L', null);
  log.payload = {
    type: 'log',
    schema: 4,
    by: 'u',
    t: '0001',
    entries: [],
  } as unknown as LocalRecord['payload'];
  const records = [
    record('L', 'L', { name: 'List' }),
    record('M', 'M', { name: 'Other' }),
    record('open', 'L', item({ completedAt: null })),
    record('recent', 'L', item({ completedAt: ago(3) })),
    record('old', 'L', item({ completedAt: ago(60) })),
    record('openChild', 'L', item({ parent: 'old' })),
    comment,
    log,
    record('elsewhere', 'M', item({ completedAt: null })),
    // Not decrypted yet: no list to add to
    record('P', 'P', null),
  ];
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  const ids = (rs: (LocalRecord | undefined)[]) => rs.map((r) => r?.id).sort();
  expect(ids(await storage.listRecords())).toEqual(['L', 'M']);
  expect(ids(await storage.hotOf('L', cutoff))).toEqual(['L', 'open', 'openChild', 'recent']);
  expect(ids(await storage.hotOf('none', cutoff))).toEqual([]);
}
