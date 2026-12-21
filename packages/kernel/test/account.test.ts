import { describe, expect, it } from 'vitest';
import {
  bindDevice,
  KeysConflictError,
  NotPasswordAccountError,
  openPasswordKeys,
  replacePassphraseSlot,
  replaceRecoverySlot,
  saveKeyBlob,
  saveNewKeys,
  newAccountKeys,
  unbindDevice,
  unlockFromSession,
  unlockOnDevice,
} from '@ensydo/kernel';
import type { AccountApi } from '../src/types/account';
import {
  DEFAULT_KDF,
  LOGIN_KDF,
  generateKey,
  generateRecoveryKey,
  unwrapWithLoginKey,
  unwrapWithRecoveryKey,
  WrongRecoveryKeyError,
  wrapWithRecoveryKey,
  wrapMasterKey,
  wrapWithLoginKey,
  WrongPassphraseError,
} from '@ensydo/kernel';
import type { LoginKeys } from '../src/types/legacy-labels';
import type { KdfParams, KeysResponse } from '../src/types/protocol';
import { MemoryStorage } from '@ensydo/kernel';

/** Login keys with this wrapKey (openPasswordKeys reads only wrapKey, kdf and old). */
const lk = (wrapKey: Uint8Array, kdf: KdfParams = LOGIN_KDF): LoginKeys => ({
  authKey: '',
  wrapKey,
  kdf,
});

/** The server's side of the account calls, in memory. */
function fakeApi() {
  const state = { keys: null as KeysResponse | null, sessionKey: null as string | null };
  const api: AccountApi = {
    getKeys: async () => state.keys,
    putKeys: async (blob, rev) => {
      if ((state.keys?.rev ?? 0) !== rev) return null;
      state.keys = { blob, rev: rev + 1 };
      return rev + 1;
    },
    getSessionKey: async () => state.sessionKey,
    putSessionKey: async (key) => void (state.sessionKey = key),
    putIdentity: async () => {},
    getShares: async () => [],
    acceptShare: async () => true,
    declineShare: async () => {},
  };
  return { api, state };
}

describe('key blob', () => {
  it('creates the keys of a password account on first use, then opens them again', async () => {
    const { api, state } = fakeApi();
    const wrapKey = await generateKey();
    const first = await openPasswordKeys(api, lk(wrapKey));
    expect(first.recoveryKey).toBeTruthy();
    expect(state.keys?.rev).toBe(1);
    const again = await openPasswordKeys(api, lk(wrapKey));
    expect(again.recoveryKey).toBeNull();
    expect(again.masterKey).toEqual(first.masterKey);
    expect(await unwrapWithRecoveryKey(state.keys!.blob, first.recoveryKey!)).toEqual(
      first.masterKey,
    );
  });

  it('fails like the clients expect', async () => {
    const { api, state } = fakeApi();
    const wrapKey = await generateKey();
    await openPasswordKeys(api, lk(wrapKey));
    await expect(openPasswordKeys(api, lk(await generateKey()))).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    const passphrase = await newAccountKeys((mk) => wrapMasterKey(mk, 'pass', { ...fast }));
    state.keys = null;
    await saveNewKeys(api, passphrase);
    await expect(openPasswordKeys(api, lk(wrapKey))).rejects.toBeInstanceOf(
      NotPasswordAccountError,
    );
  });

  it("sets a password account up with its keys' parameters, and opens only with those", async () => {
    const { api, state } = fakeApi();
    const wrapKey = await generateKey();
    const first = await openPasswordKeys(api, lk(wrapKey, DEFAULT_KDF));
    expect(state.keys!.blob.passphrase).toMatchObject({ login: true, kdf: DEFAULT_KDF });
    expect((await openPasswordKeys(api, lk(wrapKey, DEFAULT_KDF))).masterKey).toEqual(
      first.masterKey,
    );
    // Keys from other parameters than the slot's are another password's: nothing is tried.
    await expect(openPasswordKeys(api, lk(wrapKey, LOGIN_KDF))).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
  });

  it('reports a conflict when the keys were set up elsewhere meanwhile', async () => {
    const { api, state } = fakeApi();
    api.getKeys = async () => null; // looked empty, then someone else saved
    state.keys = { blob: (await newBlob()).blob, rev: 1 };
    await expect(openPasswordKeys(api, lk(await generateKey()))).rejects.toBeInstanceOf(
      KeysConflictError,
    );
  });

  it('replaces the passphrase slot only if the blob has not changed', async () => {
    const { api, state } = fakeApi();
    const keys = await newAccountKeys((mk) => wrapWithLoginKey(mk, new Uint8Array(32), LOGIN_KDF));
    const saved = (await saveNewKeys(api, keys))!;
    const slot = await wrapWithLoginKey(keys.masterKey, new Uint8Array(32).fill(1), LOGIN_KDF);
    const next = await replacePassphraseSlot(api, saved, slot);
    expect(next?.rev).toBe(2);
    expect(state.keys?.blob.passphrase).toEqual(slot);
    expect(await replacePassphraseSlot(api, saved, slot)).toBeNull();
  });

  it('saves a blob around a recovery slot made before: the same recovery key opens it', async () => {
    const { api, state } = fakeApi();
    const masterKey = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const kept = await wrapWithRecoveryKey(masterKey, recoveryKey);
    const slot = await wrapWithLoginKey(masterKey, new Uint8Array(32), LOGIN_KDF);
    const saved = (await saveKeyBlob(api, slot, kept))!;
    expect(saved.rev).toBe(1);
    expect(state.keys!.blob.recovery).toEqual(kept);
    expect(await unwrapWithRecoveryKey(state.keys!.blob, recoveryKey)).toEqual(masterKey);
    // Set up elsewhere meanwhile: nothing replaced.
    expect(
      await saveKeyBlob(api, slot, await wrapWithRecoveryKey(masterKey, recoveryKey)),
    ).toBeNull();
    expect(state.keys!.blob.recovery).toEqual(kept);
  });

  it('replaces the recovery slot: the new key opens, the old one no longer, the passphrase still does', async () => {
    const { api, state } = fakeApi();
    const wrapKey = new Uint8Array(32);
    const keys = await newAccountKeys((mk) => wrapWithLoginKey(mk, wrapKey, LOGIN_KDF));
    const saved = (await saveNewKeys(api, keys))!;
    const recoveryKey = await generateRecoveryKey();
    const slot = await wrapWithRecoveryKey(keys.masterKey, recoveryKey);
    const next = await replaceRecoverySlot(api, saved, slot);
    expect(next?.rev).toBe(2);
    const blob = state.keys!.blob;
    expect(await unwrapWithRecoveryKey(blob, recoveryKey)).toEqual(keys.masterKey);
    await expect(unwrapWithRecoveryKey(blob, keys.recoveryKey)).rejects.toBeInstanceOf(
      WrongRecoveryKeyError,
    );
    expect(await unwrapWithLoginKey(blob, wrapKey)).toEqual(keys.masterKey);
    // A backup made before keeps the old slot, which the old key still opens.
    expect(await unwrapWithRecoveryKey(saved.blob, keys.recoveryKey)).toEqual(keys.masterKey);
    expect(await replaceRecoverySlot(api, saved, slot)).toBeNull();
  });
});

const fast = { alg: 'argon2id13' as const, opslimit: 1, memlimit: 8 * 1024 * 1024 };

async function newBlob() {
  const { api } = fakeApi();
  const keys = await newAccountKeys((mk) => wrapWithLoginKey(mk, new Uint8Array(32), LOGIN_KDF));
  return (await saveNewKeys(api, keys))!;
}

describe('session-bound unlock', () => {
  it('opens only with the session key, and drops the binding when that fails', async () => {
    const { api, state } = fakeApi();
    const storage = new MemoryStorage();
    const mk = await generateKey();
    expect(await unlockFromSession(storage, api, 'u1')).toBeUndefined();
    await bindDevice(storage, api, 'u1', mk);
    expect(await unlockFromSession(storage, api, 'u1')).toEqual(mk);
    expect(await unlockFromSession(storage, api, 'u2')).toBeUndefined(); // another user
    expect(await storage.getMeta('sealedMasterKey')).toBe('');
    await bindDevice(storage, api, 'u1', mk);
    state.sessionKey = null; // session revoked or replaced
    expect(await unlockFromSession(storage, api, 'u1')).toBeUndefined();
    expect(await storage.getMeta('sealedMasterKey')).toBe('');
  });

  it('starts from the device copy without the server, until the session check drops it', async () => {
    const { api, state } = fakeApi();
    const storage = new MemoryStorage();
    const mk = await generateKey();
    expect(await unlockOnDevice(storage, 'u1')).toBeUndefined();
    await bindDevice(storage, api, 'u1', mk);
    const offline: AccountApi = {
      ...api,
      getSessionKey: () => Promise.reject(new Error('offline')),
    };
    // Offline: the device's copy opens it.
    expect(await unlockOnDevice(storage, 'u1')).toEqual(mk);
    await expect(unlockFromSession(storage, offline, 'u1')).rejects.toThrow('offline');
    expect(await unlockOnDevice(storage, 'u1')).toEqual(mk);
    expect(await unlockOnDevice(storage, 'u2')).toBeUndefined(); // another user's context
    // The session ended: the online check drops the copy with the sealed key.
    state.sessionKey = null;
    expect(await unlockFromSession(storage, api, 'u1')).toBeUndefined();
    expect(await storage.getMeta('sessionKeyCopy')).toBe('');
    expect(await unlockOnDevice(storage, 'u1')).toBeUndefined();
  });

  it('reads the sealed key and the device copy at once (each a Keystore call in the app)', async () => {
    const { api } = fakeApi();
    const storage = new MemoryStorage();
    const mk = await generateKey();
    await bindDevice(storage, api, 'u1', mk);
    let open = 0;
    let most = 0;
    const slow = {
      getMeta: async (key: string) => {
        most = Math.max(most, ++open);
        await new Promise<void>((r) => setTimeout(r, 5));
        open--;
        return storage.getMeta(key);
      },
      setMeta: (key: string, value: string) => storage.setMeta(key, value),
    };
    expect(await unlockOnDevice(slow, 'u1')).toEqual(mk);
    expect(most).toBe(2);
  });

  it('keeps a device copy for a device bound before copies were kept', async () => {
    const { api } = fakeApi();
    const storage = new MemoryStorage();
    const mk = await generateKey();
    await bindDevice(storage, api, 'u1', mk);
    await storage.setMeta('sessionKeyCopy', ''); // as before the copy existed
    expect(await unlockOnDevice(storage, 'u1')).toBeUndefined();
    expect(await unlockFromSession(storage, api, 'u1')).toEqual(mk);
    expect(await unlockOnDevice(storage, 'u1')).toEqual(mk);
    await unbindDevice(storage);
    expect(await unlockOnDevice(storage, 'u1')).toBeUndefined();
    expect(await unlockFromSession(storage, api, 'u1')).toBeUndefined();
  });
});
