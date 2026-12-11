import 'fake-indexeddb/auto';
import { generateKey } from '@ensydo/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyring, LocalKeyLockedError, useKeyVault, type KeyVault } from '../local-key';
import { DexieStorage, EnsydoDb } from '../storage';

const served = { blob: { v: 1, slots: [] }, rev: 3 };
vi.mock('../api', () => ({
  NetworkError: class NetworkError extends Error {},
  account: { getKeys: async () => served },
}));
vi.mock('../kdf', () => ({}));
vi.mock('../passkeys', () => ({}));
vi.mock('../passkey-offer', () => ({ offerPasskey: () => {} }));
vi.mock('../device-link', () => ({}));
vi.mock('../app-handoff', () => ({}));
const { Account } = await import('./account.svelte');

/**
 * An account whose app files moved to another phone (audit 01-01): the Keystore key didn't come
 * along. The boot fetches the key blob before the unlock (Boot.boot → Account.loadKeys); caching
 * it needs the storage key, which only the unlock's master key opens again (Keyring.keepWith).
 * loadKeys must not fail there, or the boot ends at the error screen and the unlock never shows.
 */

/** A device's Keystore: wraps with its own name, opens only what it wrapped. */
const phone = (secret: string): KeyVault => ({
  wrap: async (plain) => `ks1:${secret}:${plain}`,
  unwrap: async (stored) =>
    stored.startsWith(`ks1:${secret}:`) ? stored.slice(`ks1:${secret}:`.length) : null,
  isWrapped: (stored) => stored.startsWith('ks1:'),
});

afterEach(() => useKeyVault(null));

describe('an account moved to another phone', () => {
  it('gets its key blob at boot, so the unlock can open the storage key again', async () => {
    const name = `account-moved-${Math.random()}`;
    const mk = await generateKey();
    // Phone A: signed in and unlocked, its data sealed with a storage key the Keystore wraps.
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'kept');
    await keyring(a).keepWith(mk);
    a.close();

    // Phone B (device-to-device transfer): the files are there, the Keystore key isn't.
    useKeyVault(phone('B'));
    const b = new EnsydoDb(name);
    const storage = new DexieStorage(b);
    await expect(storage.getMeta('cursors')).rejects.toBeInstanceOf(LocalKeyLockedError);
    const account = new Account({
      me: { id: 'u' },
      screen: 'loading',
      message: null,
      storage,
      start: async () => {},
    } as never);

    // The boot's step before the unlock.
    await account.loadKeys();
    expect(account.hasKeys).toBe(true);

    // The unlock's master key then opens the storage key, and the data is still there.
    await keyring(b).keepWith(mk);
    expect(await storage.getMeta('cursors')).toBe('kept');
    // The key blob copy left out at boot is written now, so the next start can open offline.
    await account.cacheLeftKeys();
    expect(JSON.parse((await storage.getMeta('keys'))!)).toEqual(served);
    b.close();
  });
});
