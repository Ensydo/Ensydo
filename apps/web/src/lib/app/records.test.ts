import type { LocalRecord, SyncEngine } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keepMe, knownMe, localRecords } from './records';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const me = { id: 'u1', email: 'a@example.com', hasPassword: true };

describe('knownMe', () => {
  beforeEach(() => store.clear());

  it('is null before any start', () => {
    expect(knownMe()).toBeNull();
  });

  it('reads back the user kept, and forgets them', () => {
    keepMe(me);
    expect(knownMe()).toEqual(me);
    keepMe({ ...me, local: true });
    expect(knownMe()?.local).toBe(true);
    keepMe(null);
    expect(knownMe()).toBeNull();
  });

  it('is null when what is kept is no user (an error body a static host without a server gave)', () => {
    store.set('ensydo:me', JSON.stringify({ error: 'not_found' }));
    expect(knownMe()).toBeNull();
  });

  it('is null when what is kept is not JSON', () => {
    store.set('ensydo:me', '{oops');
    expect(knownMe()).toBeNull();
  });
});

describe('localRecords', () => {
  const rec = (id: string) => ({ id }) as unknown as LocalRecord;
  const engine = (all: LocalRecord[]) =>
    ({ storage: { all: vi.fn(async () => all) } }) as unknown as SyncEngine;

  it("takes the workspace's copy when it has one", async () => {
    const e = engine([rec('db')]);
    expect(await localRecords(async () => [rec('ws')], e)).toEqual([rec('ws')]);
    expect(e.storage.all).not.toHaveBeenCalled();
  });

  it('reads the database otherwise', async () => {
    expect(await localRecords(async () => null, engine([rec('db')]))).toEqual([rec('db')]);
  });
});
