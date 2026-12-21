import {
  generateKey,
  generateRecoveryKey,
  LOGIN_KDF,
  unwrapWithRecoveryKey,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  WrongRecoveryKeyError,
  type KeyBlob,
} from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The server's key blob */
let server: { blob: KeyBlob; rev: number } | null = null;
vi.mock('../api', () => ({
  NetworkError: class NetworkError extends Error {},
  account: {
    getKeys: async () => server,
    putKeys: async (blob: KeyBlob, rev: number) => {
      if ((server?.rev ?? 0) !== rev) return null;
      server = { blob, rev: rev + 1 };
      return rev + 1;
    },
  },
}));
vi.mock('../kdf', () => ({}));
vi.mock('../passkeys', () => ({}));
vi.mock('../passkey-offer', () => ({ offerPasskey: () => {}, markPasskeyStep: () => {} }));
vi.mock('../device-link', () => ({}));
vi.mock('../app-handoff', () => ({}));
vi.mock('../reauth.svelte', () => ({
  ReauthCancelled: class ReauthCancelled extends Error {},
  withReauth: (run: () => Promise<unknown>) => run(),
}));
vi.mock('../device', () => ({ bindDevice: async () => {} }));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const { Account } = await import('./account.svelte');

/**
 * First-time setup from Start syncing's backup (hPJWxuaS): the local profile's master key moves
 * in unchanged. Its recovery slot comes along when its key was shown (the same key); otherwise
 * the account gets a new key, shown once at the end, and stays marked unsaved until it is.
 */

/** A new account at setup, its passphrase slot ready (what Account.setup leaves) */
function settingUp() {
  const started: Uint8Array[] = [];
  const host = {
    me: { id: crypto.randomUUID(), email: 'a@example.test' } as never,
    screen: 'recovery-key' as string,
    message: null as string | null,
    storage: { getMeta: async () => null, setMeta: async () => {} },
    start: async (mk: Uint8Array) => void started.push(mk),
  };
  const account = new Account(host as never);
  (account as unknown as { wrapNew: unknown }).wrapNew = (mk: Uint8Array) =>
    wrapWithLoginKey(mk, new Uint8Array(32), LOGIN_KDF);
  // The app's start: what SyncLoop does with the master key
  host.start = async (mk) => {
    started.push(mk);
    await account.unlocked(mk, false);
  };
  return { account, started };
}

beforeEach(() => {
  server = null;
  store.clear();
});

describe('Account.restoreNew', () => {
  it('keeps the recovery slot given: the same recovery key opens the account, nothing to save', async () => {
    const { account, started } = settingUp();
    const masterKey = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const slot = await wrapWithRecoveryKey(masterKey, recoveryKey);
    let restored = false;
    expect(await account.restoreNew(masterKey, slot, async () => void (restored = true))).toBe(
      true,
    );
    expect(restored).toBe(true);
    expect(started).toEqual([masterKey]);
    expect(server!.blob.recovery).toEqual(slot);
    expect(await unwrapWithRecoveryKey(server!.blob, recoveryKey)).toEqual(masterKey);
    expect(account.unsavedKey).toBeNull();
    expect(account.recoveryUnsaved).toBe(false);
  });

  it('wraps with the recovery key given, as a backup restored at setup always did', async () => {
    const { account } = settingUp();
    const masterKey = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    await account.restoreNew(masterKey, recoveryKey, async () => {});
    expect(await unwrapWithRecoveryKey(server!.blob, recoveryKey)).toEqual(masterKey);
    expect(account.recoveryUnsaved).toBe(false);
  });

  it("without one: a new recovery key, kept to be shown and marked unsaved until it's saved", async () => {
    const { account } = settingUp();
    const masterKey = await generateKey();
    await account.restoreNew(masterKey, null, async () => {});
    const shown = account.unsavedKey!;
    expect(await unwrapWithRecoveryKey(server!.blob, shown)).toEqual(masterKey);
    expect(account.recoveryUnsaved).toBe(true);
    account.savedRecoveryKey();
    expect(account.unsavedKey).toBeNull();
    expect(account.recoveryUnsaved).toBe(false);
    // Saved for good: a later start doesn't ask.
    await account.unlocked(masterKey, false);
    expect(account.recoveryUnsaved).toBe(false);
  });

  it('Later: the key leaves memory, the mark stays across starts, and Settings makes a new one', async () => {
    const { account } = settingUp();
    const masterKey = await generateKey();
    await account.restoreNew(masterKey, null, async () => {});
    const shown = account.unsavedKey!;
    account.laterRecoveryKey();
    expect(account.unsavedKey).toBeNull();
    expect(account.recoveryUnsaved).toBe(true);
    // A reload: memory is gone, the mark isn't.
    account.reset();
    await account.unlocked(masterKey, false);
    expect(account.recoveryUnsaved).toBe(true);

    const fresh = await account.newUnsavedRecoveryKey();
    expect(fresh.recoveryKey).not.toBe(shown);
    // Not saved until typed in again (the form's save): the shown one still opens meanwhile.
    expect(await unwrapWithRecoveryKey(server!.blob, shown)).toEqual(masterKey);
    await fresh.save();
    expect(await unwrapWithRecoveryKey(server!.blob, fresh.recoveryKey)).toEqual(masterKey);
    await expect(unwrapWithRecoveryKey(server!.blob, shown)).rejects.toBeInstanceOf(
      WrongRecoveryKeyError,
    );
    // The passphrase slot stays as it was.
    expect(server!.rev).toBe(2);
    expect(account.recoveryUnsaved).toBe(false);
  });

  it('the account got keys elsewhere meanwhile: nothing restored, nothing marked', async () => {
    const { account, started } = settingUp();
    const other = await generateKey();
    server = {
      blob: {
        v: 2,
        passphrase: await wrapWithLoginKey(other, new Uint8Array(32), LOGIN_KDF),
        recovery: await wrapWithRecoveryKey(other, await generateRecoveryKey()),
      },
      rev: 1,
    };
    let restored = false;
    expect(
      await account.restoreNew(await generateKey(), null, async () => void (restored = true)),
    ).toBe(false);
    expect(restored).toBe(false);
    expect(started).toEqual([]);
    expect(account.recoveryUnsaved).toBe(false);
    expect(account.unsavedKey).toBeNull();
  });
});
