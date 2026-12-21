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
import { afterEach, describe, expect, it } from 'vitest';
import { useKeyVault, type KeyVault } from './local-key';
import { moveKeys, type PendingMove } from './move';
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
