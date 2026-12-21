import { generateKey, generateRecoveryKey, WrongRecoveryKeyError } from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyVault, type KeyVault } from '../local-key';

vi.mock('../kdf', () => ({}));
vi.mock('../passkeys', () => ({}));
vi.mock('../passkey-offer', () => ({ offerPasskey: () => {} }));
vi.mock('../device-link', () => ({}));
vi.mock('../app-handoff', () => ({}));
const { Account } = await import('./account.svelte');

/**
 * Local mode's master key and the device's vault (P2OTtf8o): wrapped once the recovery key is
 * known, never before; moved to another device, the recovery key opens it once and it's wrapped
 * by the new device's vault. Nothing is lost on the way.
 */

/** A device's Keystore: wraps with its own name, opens only what it wrapped. */
function device(name: string, opts: { refuses?: boolean } = {}): KeyVault {
  return {
    wrap: async (plain) => (opts.refuses ? null : `ks1:${name}:${plain}`),
    unwrap: async (stored) =>
      stored.startsWith(`ks1:${name}:`) ? stored.slice(`ks1:${name}:`.length) : null,
    isWrapped: (stored) => stored.startsWith('ks1:'),
  };
}

function setUp(meta = new Map<string, string>()) {
  const started: (Uint8Array | null)[] = [];
  const host = {
    me: { id: 'u', local: true } as never,
    screen: 'loading' as string,
    message: null as string | null,
    storage: {
      getMeta: async (k: string) => meta.get(k) ?? null,
      setMeta: async (k: string, v: string) => void meta.set(k, v),
    },
    start: async (mk: Uint8Array | null) => void started.push(mk),
  };
  const account = new Account(host as never);
  return { account, meta, started, kept: () => JSON.parse(meta.get('localKeys')!) };
}

const b64 = (k: Uint8Array) => Buffer.from(k).toString('base64');

/** A local profile whose recovery key was shown (backups on) */
async function knownProfile() {
  const s = setUp();
  const masterKey = await generateKey();
  const recoveryKey = await generateRecoveryKey();
  await s.account.setupLocal({ masterKey, recoveryKey });
  return { ...s, masterKey, recoveryKey };
}

afterEach(() => useKeyVault(null));

describe('local mode keys and the vault', () => {
  it("stays as it is while the recovery key isn't known: wrapped, a lost Keystore key would lose it", async () => {
    useKeyVault(device('phone'));
    const s = setUp();
    const masterKey = await s.account.setupLocal();
    expect(s.kept()).toMatchObject({ masterKey: b64(masterKey), recoveryKnown: false });
    expect(await setUp(s.meta).account.loadLocalKeys()).toEqual(masterKey);
    expect(s.kept().masterKey).toBe(b64(masterKey));
  });

  it('is wrapped once the recovery key is known, and opens with the same device', async () => {
    useKeyVault(device('phone'));
    const { kept, meta, masterKey } = await knownProfile();
    expect(kept().masterKey).toBe(`ks1:phone:${b64(masterKey)}`);
    expect(JSON.stringify(kept())).not.toContain(`"${b64(masterKey)}"`);
    const next = setUp(meta);
    expect(await next.account.loadLocalKeys()).toEqual(masterKey);
    expect(next.account.localMoved).toBe(false);
  });

  it('wraps a profile kept plain before, at the next start, once it reads back', async () => {
    const { meta, masterKey, kept } = await knownProfile();
    expect(kept().masterKey).toBe(b64(masterKey));
    // The vault refuses (an APK without Vault): stays plain.
    useKeyVault(device('phone', { refuses: true }));
    expect(await setUp(meta).account.loadLocalKeys()).toEqual(masterKey);
    expect(kept().masterKey).toBe(b64(masterKey));
    useKeyVault(device('phone'));
    expect(await setUp(meta).account.loadLocalKeys()).toEqual(masterKey);
    expect(kept().masterKey).toBe(`ks1:phone:${b64(masterKey)}`);
    expect(await setUp(meta).account.loadLocalKeys()).toEqual(masterKey);
  });

  it('moved to another device: asks for the recovery key once, then wraps it anew', async () => {
    useKeyVault(device('old'));
    const { meta, masterKey, recoveryKey, kept } = await knownProfile();
    const before = meta.get('localKeys');

    useKeyVault(device('new'));
    const moved = setUp(meta);
    expect(await moved.account.loadLocalKeys()).toBeNull();
    expect(moved.account.localMoved).toBe(true);
    // A wrong key opens nothing and changes nothing.
    await expect(moved.account.recover(await generateRecoveryKey(), '')).rejects.toBeInstanceOf(
      WrongRecoveryKeyError,
    );
    expect(meta.get('localKeys')).toBe(before);

    await moved.account.recover(recoveryKey, '');
    expect(moved.started).toEqual([masterKey]);
    expect(moved.account.localMoved).toBe(false);
    expect(kept()).toMatchObject({
      masterKey: `ks1:new:${b64(masterKey)}`,
      recovery: JSON.parse(before!).recovery,
      recoveryKnown: true,
    });
    // The next start opens without asking.
    expect(await setUp(meta).account.loadLocalKeys()).toEqual(masterKey);
  });

  it('a wrapped key where there is no vault (files copied into a browser) asks for the recovery key', async () => {
    useKeyVault(device('phone'));
    const { meta, masterKey, recoveryKey, kept } = await knownProfile();
    useKeyVault(null);
    const s = setUp(meta);
    expect(await s.account.loadLocalKeys()).toBeNull();
    expect(s.account.localMoved).toBe(true);
    await s.account.recover(recoveryKey, '');
    expect(s.started).toEqual([masterKey]);
    expect(kept().masterKey).toBe(b64(masterKey));
  });

  it("a vault that throws (the Keystore failing) counts as one that can't open it", async () => {
    useKeyVault(device('phone'));
    const { meta, kept } = await knownProfile();
    const before = kept();
    useKeyVault({ ...device('phone'), unwrap: () => Promise.reject(new Error('keystore')) });
    const s = setUp(meta);
    expect(await s.account.loadLocalKeys()).toBeNull();
    expect(s.account.localMoved).toBe(true);
    expect(kept()).toEqual(before);
  });
});
