// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { dropMoved, keepMove, moveBackup, pendingMove, type PendingMove } from '../move';
import { knownMe } from './records';

vi.mock('./sync-loop.svelte', () => ({ noServer: () => ({}), syncFetch: () => {} }));
vi.mock('../report', () => ({ reportError: () => {} }));
vi.mock('../local-card', () => ({ localStarted: () => {} }));
const { LocalMode } = await import('./local-mode.svelte');

const profile: PendingMove['me'] = { id: 'profile', email: null, hasPassword: false, local: true };

/** Another connection to the move's backup, which holds its deletion up until it's closed */
const holdBackup = () =>
  new Promise<IDBDatabase>((done, failed) => {
    const open = indexedDB.open('pending-move');
    open.onsuccess = () => done(open.result);
    open.onerror = () => failed(new Error('the backup does not open'));
  });

function setUp() {
  const opened: string[] = [];
  const host = { me: null, local: false, moving: true, screen: 'login' };
  const boot = {
    bootLocal: async (me: { id: string }) => void opened.push(me.id, knownMe()?.id ?? 'nobody'),
  };
  const parts = { account: {}, boot, stop: () => {} };
  return { host, opened, local: new LocalMode(host as never, parts as never) };
}

beforeEach(() => localStorage.clear());

it('giving up a move opens the local profile without waiting for its backup to be deleted', async () => {
  await keepMove(profile, new Blob(['backup']));
  const held = await holdBackup();
  const { host, opened, local } = setUp();
  const cancelled = local.cancelMove();
  expect([knownMe()?.id, pendingMove()]).toEqual(['profile', null]);
  await cancelled;
  expect(opened).toEqual(['profile', 'profile']);
  expect([host.moving, host.screen]).toEqual([false, 'loading']);
  held.close();
});

it('a move made again right after giving one up keeps its own backup', async () => {
  await keepMove(profile, new Blob(['first']));
  const held = await holdBackup();
  await setUp().local.cancelMove();
  const again = keepMove(profile, new Blob(['the second']));
  held.close();
  await again;
  await dropMoved();
  expect(await moveBackup()).not.toBeNull();
});
