import {
  generateKey,
  generateRecoveryKey,
  LOGIN_KDF,
  unwrapWithRecoveryKey,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  type KeyBlob,
} from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The server's key blob, and whether its answer to a change gets lost */
let server: { blob: KeyBlob; rev: number };
let lost = false;
let offline = false;
vi.mock('../api', () => {
  class NetworkError extends Error {}
  return {
    NetworkError,
    account: {
      getKeys: async () => {
        if (offline) throw new NetworkError('offline');
        return structuredClone(server);
      },
      putKeys: async (blob: KeyBlob, rev: number) => {
        if (server.rev !== rev) return null;
        server = structuredClone({ blob, rev: rev + 1 });
        if (lost) throw new NetworkError('lost');
        return rev + 1;
      },
    },
  };
});
const wrapKey = new Uint8Array(32);
vi.mock('../kdf', () => ({ loginKeysInWorker: async () => ({ wrapKey }) }));
vi.mock('../passkeys', () => ({}));
vi.mock('../passkey-offer', () => ({ offerPasskey: () => {}, markPasskeyStep: () => {} }));
vi.mock('../device-link', () => ({}));
vi.mock('../app-handoff', () => ({}));
vi.mock('../reauth.svelte', () => ({
  ReauthCancelled: class ReauthCancelled extends Error {},
  withReauth: (run: () => Promise<unknown>) => run(),
}));
vi.mock('../device', () => ({ bindDevice: async () => {} }));
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { Account } = await import('./account.svelte');

let masterKey: Uint8Array;
let account: InstanceType<typeof Account>;
beforeEach(async () => {
  lost = offline = false;
  masterKey = await generateKey();
  server = {
    blob: {
      v: 2,
      passphrase: await wrapWithLoginKey(masterKey, wrapKey, LOGIN_KDF),
      recovery: await wrapWithRecoveryKey(masterKey, await generateRecoveryKey()),
    },
    rev: 3,
  };
  account = new Account({
    me: { id: 'u', email: 'a@example.test' },
    storage: { getMeta: async () => null, setMeta: async () => {} },
  } as never);
  await account.unlocked(masterKey, false);
});

describe('Account.newRecoveryKey', () => {
  it('a save whose answer got lost is saved on the next try', async () => {
    const { recoveryKey, save } = await account.newRecoveryKey('password');
    lost = true;
    await expect(save()).rejects.toThrow('lost');
    lost = false;
    // Still unclear while the server can't be asked: not "changed on another device".
    offline = true;
    await expect(save()).rejects.toThrow('offline');
    offline = false;
    // The server has the new key by now, so the old one opens nothing.
    await save();
    expect(await unwrapWithRecoveryKey(server.blob, recoveryKey)).toEqual(masterKey);
  });

  it('keys changed on another device meanwhile: not saved', async () => {
    const { save } = await account.newRecoveryKey('password');
    const other = await wrapWithRecoveryKey(masterKey, await generateRecoveryKey());
    server = { blob: { ...server.blob, recovery: other }, rev: 4 };
    await expect(save()).rejects.toThrow();
    expect(server.blob.recovery).toEqual(other);
  });
});
