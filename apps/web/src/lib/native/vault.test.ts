import { MemoryStorage } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A stand-in for Vault.kt: `phone` is the Keystore key; another value = another phone. */
const fake = { phone: 'A', can: true, garbleStored: false };
vi.mock('./bridge', () => ({
  native: {
    vaultSeal: async (plain: string) => (fake.can ? `ks1:${fake.phone}:${plain}` : null),
    vaultOpen: async (sealed: string) => {
      const [, phone, ...rest] = sealed.split(':');
      return phone === fake.phone ? rest.join(':') : null;
    },
  },
}));
// The app: platform.ts reads it at import.
vi.stubGlobal('Capacitor', { isNativePlatform: () => true });

const store = new Map<string, string>();
const stubStorage = () =>
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) =>
      void store.set(k, fake.garbleStored && k === 'ensydo:token-ks' ? 'ks1:X:junk' : v),
    removeItem: (k: string) => void store.delete(k),
  });

const load = async () => {
  vi.resetModules();
  const vault = await import('./vault');
  const platform = await import('./platform');
  return { ...vault, token: platform.token };
};

beforeEach(() => {
  store.clear();
  stubStorage();
  Object.assign(fake, { phone: 'A', can: true, garbleStored: false });
});

describe('the token', () => {
  it('is wrapped on the first start after the update, and the plain copy goes', async () => {
    store.set('ensydo:token', 't1');
    const { loadToken, token } = await load();
    await loadToken();
    expect(token()).toBe('t1');
    expect(store.get('ensydo:token')).toBeUndefined();
    expect(store.get('ensydo:token-ks')).toBe('ks1:A:t1');
    // The next start opens the wrapped one.
    const again = await load();
    await again.loadToken();
    expect(again.token()).toBe('t1');
  });

  it('stays plain on an APK without the vault', async () => {
    fake.can = false;
    store.set('ensydo:token', 't1');
    const { loadToken, token, saveToken } = await load();
    await loadToken();
    expect(token()).toBe('t1');
    expect(store.get('ensydo:token')).toBe('t1');
    await saveToken('t2');
    expect(token()).toBe('t2');
    expect(store.get('ensydo:token')).toBe('t2');
    expect(store.has('ensydo:token-ks')).toBe(false);
  });

  it('keeps the plain copy when the stored wrapped one does not read back', async () => {
    fake.garbleStored = true;
    store.set('ensydo:token', 't1');
    const { loadToken, token } = await load();
    await loadToken();
    expect(token()).toBe('t1');
    expect(store.get('ensydo:token')).toBe('t1');
    expect(store.has('ensydo:token-ks')).toBe(false);
  });

  it('is gone on another phone: signed out, nothing left', async () => {
    store.set('ensydo:token-ks', 'ks1:A:t1');
    fake.phone = 'B';
    const { loadToken, token } = await load();
    await loadToken();
    expect(token()).toBeNull();
    expect(store.size).toBe(0);
  });

  it('takes a plain copy left by a rewrap that was cut off', async () => {
    store.set('ensydo:token-ks', 'ks1:A:t1');
    store.set('ensydo:token', 't1');
    const { loadToken, token } = await load();
    await loadToken();
    expect(token()).toBe('t1');
    expect(store.has('ensydo:token')).toBe(false);
  });

  it('is wrapped when saved, and goes on logout', async () => {
    const { loadToken, saveToken, token } = await load();
    await loadToken();
    expect(token()).toBeNull();
    await saveToken('t2');
    expect(token()).toBe('t2');
    expect(store.get('ensydo:token-ks')).toBe('ks1:A:t2');
    expect(store.has('ensydo:token')).toBe(false);
    await saveToken(null);
    expect(token()).toBeNull();
    expect(store.size).toBe(0);
  });
});

describe('the sealed master key', () => {
  it('is wrapped when read from before, and reads the same', async () => {
    const storage = new MemoryStorage();
    await storage.setMeta('sealedMasterKey', '{"n":1}');
    const { vaultMeta } = await load();
    const meta = vaultMeta(storage);
    expect(await meta.getMeta('sealedMasterKey')).toBe('{"n":1}');
    expect(await storage.getMeta('sealedMasterKey')).toBe('ks1:A:{"n":1}');
    expect(await meta.getMeta('sealedMasterKey')).toBe('{"n":1}');
  });

  it('is wrapped when bound, other meta is left alone', async () => {
    const storage = new MemoryStorage();
    const { vaultMeta } = await load();
    const meta = vaultMeta(storage);
    await meta.setMeta('sealedMasterKey', '{"n":2}');
    await meta.setMeta('other', 'x');
    expect(await storage.getMeta('sealedMasterKey')).toBe('ks1:A:{"n":2}');
    expect(await storage.getMeta('other')).toBe('x');
    // Unbinding writes '' as it is.
    await meta.setMeta('sealedMasterKey', '');
    expect(await storage.getMeta('sealedMasterKey')).toBe('');
  });

  it('stays plain on an APK without the vault', async () => {
    fake.can = false;
    const storage = new MemoryStorage();
    await storage.setMeta('sealedMasterKey', '{"n":1}');
    const { vaultMeta } = await load();
    expect(await vaultMeta(storage).getMeta('sealedMasterKey')).toBe('{"n":1}');
    expect(await storage.getMeta('sealedMasterKey')).toBe('{"n":1}');
  });

  it('reads as none on another phone, so the app asks to unlock', async () => {
    const storage = new MemoryStorage();
    await storage.setMeta('sealedMasterKey', 'ks1:A:{"n":1}');
    fake.phone = 'B';
    const { vaultMeta } = await load();
    expect(await vaultMeta(storage).getMeta('sealedMasterKey')).toBe('');
    expect(await storage.getMeta('sealedMasterKey')).toBe('');
  });
});

describe('the device copy of the session key', () => {
  it('is wrapped like the sealed key, and reads as none on another phone', async () => {
    const storage = new MemoryStorage();
    const { vaultMeta } = await load();
    await vaultMeta(storage).setMeta('sessionKeyCopy', 'k1');
    expect(await storage.getMeta('sessionKeyCopy')).toBe('ks1:A:k1');
    expect(await vaultMeta(storage).getMeta('sessionKeyCopy')).toBe('k1');
    fake.phone = 'B';
    expect(await vaultMeta(storage).getMeta('sessionKeyCopy')).toBe('');
    expect(await storage.getMeta('sessionKeyCopy')).toBe('');
  });
});
