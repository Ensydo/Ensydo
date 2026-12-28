import 'fake-indexeddb/auto';
import {
  generateKey,
  generateRecoveryKey,
  keyBlob,
  LOGIN_KDF,
  toBase64,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  type BackupManifest,
  type RecoverySlot,
} from '@ensydo/kernel';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepLeftLocal, keepMe, leftLocal } from './app/records';
import { useKeyVault, type KeyVault } from './local-key';
import {
  dropMoved,
  forgetMove,
  keepMove,
  moveBackup,
  moveFilesLeft,
  moveAdding,
  moveKeys,
  moveRecordsLeft,
  moveWaiting,
  pendingMove,
  type PendingMove,
} from './move';
import { dbName, EnsydoDb } from './storage';

/**
 * Start syncing's backup opens with the local profile's own keys, still on this device
 * (hPJWxuaS): no recovery key across the sign-in. Only the profile's own, only where they open.
 */

const me = (id: string): PendingMove['me'] => ({
  id,
  email: null,
  hasPassword: false,
  local: true,
});
const move = (id: string): PendingMove => ({ me: me(id), at: Date.now() });
const manifest = (recovery: RecoverySlot): BackupManifest => ({
  format: 'ensydo-backup',
  v: 1,
  createdAt: new Date().toISOString(),
  userId: crypto.randomUUID(),
  recovery,
  spaces: [],
});

/** A local profile's database with its kept keys (`localKeys`, as account.svelte.ts writes them) */
async function profile(keys: (masterKey: string, recovery: RecoverySlot) => unknown) {
  const id = crypto.randomUUID();
  const masterKey = await generateKey();
  const recovery = await wrapWithRecoveryKey(masterKey, await generateRecoveryKey());
  const db = new EnsydoDb(dbName(id));
  await db.meta.put({
    key: 'localKeys',
    value: JSON.stringify(keys(await toBase64(masterKey), recovery)),
  });
  db.close();
  return { id, masterKey, recovery };
}

/** A device's Keystore: wraps with its own name, opens only what it wrapped. */
const device = (name: string): KeyVault => ({
  wrap: async (plain) => `ks1:${name}:${plain}`,
  unwrap: async (stored) =>
    stored.startsWith(`ks1:${name}:`) ? stored.slice(`ks1:${name}:`.length) : null,
  isWrapped: (stored) => stored.startsWith('ks1:'),
});

afterEach(() => useKeyVault(null));

describe('moveKeys', () => {
  it("opens the move with the profile's master key, its recovery slot and whether its key was shown", async () => {
    const p = await profile((masterKey, recovery) => ({
      masterKey,
      recovery,
      recoveryKnown: false,
    }));
    expect(await moveKeys(move(p.id), manifest(p.recovery))).toEqual({
      masterKey: p.masterKey,
      recovery: p.recovery,
      recoveryKnown: false,
    });
  });

  it('opens a key the vault wrapped, on the device whose vault it is', async () => {
    const p = await profile((masterKey, recovery) => ({
      masterKey: `ks1:phone:${masterKey}`,
      recovery,
      recoveryKnown: true,
    }));
    useKeyVault(device('phone'));
    expect((await moveKeys(move(p.id), manifest(p.recovery)))?.masterKey).toEqual(p.masterKey);
    // Another device's vault doesn't open it: the recovery key does then.
    useKeyVault(device('other'));
    expect(await moveKeys(move(p.id), manifest(p.recovery))).toBeNull();
  });

  it("is null for a backup that isn't this profile's: another recovery slot", async () => {
    const p = await profile((masterKey, recovery) => ({
      masterKey,
      recovery,
      recoveryKnown: true,
    }));
    const other = await wrapWithRecoveryKey(await generateKey(), await generateRecoveryKey());
    expect(await moveKeys(move(p.id), manifest(other))).toBeNull();
  });

  it('is null without the keys here: no database, no kept keys, a profile from the time of the lock', async () => {
    const slot = await wrapWithRecoveryKey(await generateKey(), await generateRecoveryKey());
    expect(await moveKeys(move(crypto.randomUUID()), manifest(slot))).toBeNull();

    const empty = crypto.randomUUID();
    const db = new EnsydoDb(dbName(empty));
    await db.meta.put({ key: 'deviceId', value: 'd' });
    db.close();
    expect(await moveKeys(move(empty), manifest(slot))).toBeNull();

    const login = await wrapWithLoginKey(await generateKey(), await generateKey(), LOGIN_KDF);
    const locked = await profile((_, recovery) => ({
      blob: keyBlob(login, recovery),
      recoveryKnown: true,
    }));
    expect(await moveKeys(move(locked.id), manifest(locked.recovery))).toBeNull();
  });
});

describe('forgetMove', () => {
  const values = new Map<string, string>();
  beforeEach(() => {
    values.clear();
    const storage = {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
      removeItem: (k: string) => void values.delete(k),
    };
    // Its values are its own keys, as a browser's (Object.keys).
    vi.stubGlobal(
      'localStorage',
      new Proxy(storage, {
        ownKeys: () => [...values.keys()],
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      }),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A move under way from a local profile, with search by meaning's index and Ask's data */
  async function moving() {
    const { id } = await profile((masterKey) => ({ masterKey }));
    for (const more of ['meaning', 'ai']) {
      const db = new Dexie(`${dbName(id)}-${more}`);
      db.version(1).stores({ rows: 'id' });
      await db.open();
      db.close();
    }
    await keepMove(me(id), new Blob(['backup']));
    return id;
  }
  const left = async (id: string) =>
    (await Dexie.getDatabaseNames()).filter((n) => n === 'pending-move' || n.includes(id)).sort();

  it('done: the backup and everything of the local profile go', async () => {
    const id = await moving();
    // Something a closing page kept of it (kept-edits.ts)
    localStorage.setItem(`ensydo:acted:${dbName(id)}:page`, 'sealed');
    await forgetMove(true);
    expect(await left(id)).toEqual([]);
    expect(values.size).toBe(0);
  });

  it('given up: only the backup goes', async () => {
    const id = await moving();
    await forgetMove(false);
    await dropMoved();
    expect(await left(id)).toEqual([dbName(id), `${dbName(id)}-ai`, `${dbName(id)}-meaning`]);
    expect(pendingMove()).toBeNull();
  });

  it('cut short by a reload: the next start deletes the rest (xDzlhfj8)', async () => {
    const id = await moving();
    // The page goes away while the backup is being deleted: nothing after that runs.
    const cut = vi.spyOn(Dexie, 'delete').mockReturnValue(new Dexie.Promise<void>(() => {}));
    // (Its lock goes with it: this page's never held any.)
    vi.stubGlobal('navigator', {});
    void forgetMove(true);
    cut.mockRestore();
    expect(pendingMove()).toBeNull();
    expect(await left(id)).toContain(dbName(id));

    await dropMoved();
    expect(await left(id)).toEqual([]);
    expect(values.size).toBe(0);
  });

  it("a database that can't be deleted is tried again", async () => {
    const id = await moving();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(EnsydoDb, 'delete').mockRejectedValueOnce(new Error('busy'));
    await forgetMove(true);
    expect(await left(id)).toContain(dbName(id));

    await dropMoved();
    expect(await left(id)).toEqual([]);
  });

  it("an earlier move's leftovers go before the next backup is kept, which stays", async () => {
    const [before, id] = [await moving(), await moving()];
    values.set('ensydo:moved', before);
    values.delete('ensydo:move');
    await keepMove(me(id), new Blob(['backup']));
    expect(await left(before)).toEqual(['pending-move']);
    await dropMoved();
    expect(await moveBackup()).not.toBeNull();
    expect(await left(id)).toContain(dbName(id));
  });

  it('a local profile whose own move is still under way stays', async () => {
    const id = await moving();
    values.set('ensydo:moved', id);
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
    expect(await left(id)).toContain('pending-move');
  });

  it('gone back to from another tab: the live profile stays, whatever the note says', async () => {
    const id = await moving();
    // Tab 1: the Add is done, the page closes before the profile is deleted.
    values.delete('ensydo:move');
    values.set('ensydo:moved', id);
    // Tab 2: "Keep using this device only".
    keepMe(me(id));
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
    // Not later either, once it's logged out of or an account is open.
    keepMe(me('account'));
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
  });

  it('logged out of again: the profile Continue opens stays', async () => {
    const id = await moving();
    values.delete('ensydo:move');
    values.set('ensydo:moved', id);
    keepLeftLocal(me(id));
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
    expect(values.has('ensydo:moved')).toBe(false);
  });

  it('given up although noted as done: the profile stays', async () => {
    const id = await moving();
    // The page went away between the note and forgetting the move.
    values.set('ensydo:moved', id);
    await forgetMove(false);
    expect(await left(id)).toContain(dbName(id));
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
  });

  it('moving again although noted as done: the profile stays, its keys open the backup', async () => {
    const id = await moving();
    values.delete('ensydo:move');
    values.set('ensydo:moved', id);
    await keepMove(me(id), new Blob(['backup']));
    await dropMoved();
    expect(await left(id)).toContain(dbName(id));
    expect(await moveBackup()).not.toBeNull();
    expect(values.has('ensydo:moved')).toBe(false);
  });

  it('done, still kept as logged out of: it goes, and is not asked about again', async () => {
    const id = await moving();
    keepLeftLocal(me(id));
    await forgetMove(true);
    expect(leftLocal()).toBeNull();
    expect(await left(id)).toEqual([]);
  });

  describe('logging out of the account before it has all the records', () => {
    it('the next login goes on with the Add, not only with the attachments', async () => {
      await keepMove(me('profile'), new Blob(['backup']));
      moveAdding('account');
      moveFilesLeft('account');
      expect(moveWaiting()).toBe(false);
      moveRecordsLeft('account');
      expect(moveWaiting()).toBe(true);
      expect(pendingMove()).toMatchObject({ me: { id: 'profile' }, adding: 'account' });
      expect(await moveBackup()).not.toBeNull();
    });

    it("another account's move stays as it is", async () => {
      await keepMove(me('profile'), new Blob(['backup']));
      moveFilesLeft('account');
      moveRecordsLeft('other');
      expect(pendingMove()?.filesInto).toBe('account');
    });
  });
});
