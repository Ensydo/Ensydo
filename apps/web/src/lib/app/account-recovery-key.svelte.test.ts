import {
  generateKey,
  generateRecoveryKey,
  LOGIN_KDF,
  unwrapWithLoginKey,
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
/** The email changed on another device: the server takes new keys only once the password came. */
let reauth = false;
/** The password the server has now, as the login keys prove it. */
let authKey = 'auth';
/** Runs once, right after a password was checked. */
let checked: (() => void) | null = null;
vi.mock('../api', () => {
  class NetworkError extends Error {}
  class ReauthRequiredError extends Error {}
  return {
    NetworkError,
    ReauthRequiredError,
    loginParams: async () => ({ kdf: LOGIN_KDF, labels: 2 }),
    verifyPassword: async (given: string) => {
      if (given !== authKey) return 'invalid_credentials';
      reauth = false;
      checked?.();
      checked = null;
      return null;
    },
    account: {
      getKeys: async () => {
        if (offline) throw new NetworkError('offline');
        return structuredClone(server);
      },
      putKeys: async (blob: KeyBlob, rev: number) => {
        if (reauth) throw new ReauthRequiredError();
        if (server.rev !== rev) return null;
        server = structuredClone({ blob, rev: rev + 1 });
        if (lost) throw new NetworkError('lost');
        return rev + 1;
      },
    },
  };
});
const wrapKey = new Uint8Array(32);
/** The new address's keys: others than the old one's. */
const newWrapKey = new Uint8Array(32).fill(1);
vi.mock('../kdf', () => ({
  loginKeysInWorker: async (email: string) => ({
    wrapKey: email === 'new@example.test' ? newWrapKey : wrapKey,
    authKey: email === 'new@example.test' ? 'new' : 'auth',
    kdf: LOGIN_KDF,
  }),
}));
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
  lost = offline = reauth = false;
  authKey = 'auth';
  checked = null;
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

describe('Account.recover', () => {
  /** Signed in with the old address, and waiting for the recovery key. */
  async function waiting() {
    const recoveryKey = await generateRecoveryKey();
    server.blob.recovery = await wrapWithRecoveryKey(masterKey, recoveryKey);
    const host = {
      me: { id: 'u', email: 'a@example.test' },
      storage: { getMeta: async () => null, setMeta: async () => {} },
      message: null,
      start: async () => {},
      refreshMe: async () => (host.me.email = 'new@example.test'),
    };
    const account = new Account(host as never);
    account.loggedIn({ wrapKey, authKey: 'auth', kdf: LOGIN_KDF } as never);
    return { account, recoveryKey };
  }

  it.each([
    ['before', () => void (authKey = 'new')],
    ['while it saves', () => void (checked = () => ((authKey = 'new'), (reauth = true)))],
  ])('the email changed elsewhere %s: the password is asked for', async (_, change) => {
    const { account, recoveryKey } = await waiting();
    const stored = structuredClone(server.blob);
    change();
    await expect(account.recover(recoveryKey, '')).rejects.toThrow();
    // Nothing from the old address was saved, and the password opens the data with the new one.
    expect(server.blob).toEqual(stored);
    expect(account.loginKeyHeld).toBe(false);
    await account.recover(recoveryKey, 'password');
    expect(await unwrapWithLoginKey(server.blob, newWrapKey)).toEqual(masterKey);
  });

  it('a while after the login: the password given then still does', async () => {
    const { account, recoveryKey } = await waiting();
    reauth = true;
    await account.recover(recoveryKey, '');
    expect(await unwrapWithLoginKey(server.blob, wrapKey)).toEqual(masterKey);
  });
});
