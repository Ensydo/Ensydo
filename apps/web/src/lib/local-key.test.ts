import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** libsodium's load, held until the test lets it finish (a phone's start: ~0.1–0.3 s) */
const sodium = vi.hoisted(() => {
  let release!: () => void;
  let gate = new Promise<void>((ok) => (release = ok));
  return {
    gate: () => gate,
    release: () => release(),
    hold: () => (gate = new Promise<void>((ok) => (release = ok))),
  };
});
vi.mock('@ensydo/kernel', async (original) => {
  const core = await original<typeof import('@ensydo/kernel')>();
  return { ...core, localCrypto: () => sodium.gate().then(() => core.localCrypto()) };
});

const { keyring, useKeyVault } = await import('./local-key');
const { DexieStorage, EnsydoDb } = await import('./storage');

describe("the local key's load", () => {
  afterEach(() => useKeyVault(null));

  it('asks the vault to open the key while libsodium is still loading (5mp0mZGw)', async () => {
    const name = `sodium-${Math.random()}`;
    // A key wrapped by the vault, as the Android app keeps it.
    const vault = {
      wrap: async (plain: string) => `ks1:${plain}`,
      unwrap: vi.fn(async (stored: string) => stored.slice('ks1:'.length)),
      isWrapped: (stored: string) => stored.startsWith('ks1:'),
    };
    useKeyVault(vault);
    const made = new EnsydoDb(name);
    const loaded = keyring(made).get();
    sodium.release();
    const key = (await loaded).k.key;
    await new DexieStorage(made).setMeta('cursors', 'v');
    made.close();
    expect(vault.unwrap).not.toHaveBeenCalled();

    // The next start: the Keystore's unwrap goes out before libsodium is there (its calls queue
    // in the native side behind the others the start makes; waiting for libsodium first put this
    // one last, on the start's path).
    sodium.hold();
    const db = new EnsydoDb(name);
    const opening = keyring(db).get();
    await vi.waitFor(() => expect(vault.unwrap).toHaveBeenCalledOnce());
    sodium.release();
    expect((await opening).k.key).toEqual(key);
    expect(await new DexieStorage(db).getMeta('cursors')).toBe('v');
    db.close();
  });
});
