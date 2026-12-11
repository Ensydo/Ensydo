import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The desktop app's vault (apps/desktop/src/vault.ts) behind the same vault.ts as Android's:
 * `machine` is the keyring's key; another value = another machine. `keyring: false` is a Linux
 * session without one (nothing is sealed), `late` one whose keyring isn't open yet (an error).
 */
const fake = { machine: 'A', keyring: true, late: false };
const loggedOut = vi.fn(async () => {});
vi.stubGlobal('ensydoDesktop', {
  loggedOut,
  vaultSeal: async (plain: string) => (fake.keyring ? `ks1:${fake.machine}:${plain}` : null),
  vaultOpen: async (sealed: string) => {
    if (fake.late || !fake.keyring) return { error: 'no keyring' };
    const [, machine, ...rest] = sealed.split(':');
    return machine === fake.machine ? { plain: rest.join(':') } : { gone: true };
  },
});

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const load = async () => {
  vi.resetModules();
  const vault = await import('./vault');
  const platform = await import('./platform');
  return { ...vault, ...platform };
};

beforeEach(() => {
  store.clear();
  Object.assign(fake, { machine: 'A', keyring: true, late: false });
});

describe("the desktop app's token", () => {
  it('is a bundled app of its own', async () => {
    const { isDesktop, isBundled, isNative } = await load();
    expect([isDesktop, isBundled, isNative]).toEqual([true, true, false]);
  });

  it("is kept sealed with the keyring's key, and opens again after a restart", async () => {
    await (await load()).saveToken('secret');
    expect(store.get('ensydo:token-ks')).toBe('ks1:A:secret');
    expect(store.has('ensydo:token')).toBe(false);
    const again = await load();
    await again.loadToken();
    expect(again.token()).toBe('secret');
  });

  it("doesn't open on another machine: signed out, nothing else lost", async () => {
    await (await load()).saveToken('secret');
    fake.machine = 'B';
    const moved = await load();
    await moved.loadToken();
    expect(moved.token()).toBeNull();
  });

  it("stays as on the web without a keyring, and isn't dropped while the keyring is late", async () => {
    fake.keyring = false;
    await (await load()).saveToken('plain');
    expect(store.get('ensydo:token')).toBe('plain');
    expect((await load()).token()).toBe('plain');

    fake.keyring = true;
    await (await load()).saveToken('secret');
    fake.late = true;
    const late = await load();
    await expect(late.loadToken()).rejects.toThrow(/no keyring/);
    expect(store.get('ensydo:token-ks')).toBe('ks1:A:secret');
  });
});

describe('logging out in the desktop app', () => {
  it('tells the main process, which deletes the copies made before updates (crypto review D-B)', async () => {
    vi.resetModules();
    const { native } = await import('./bridge');
    await native.loggedOut();
    expect(loggedOut).toHaveBeenCalledOnce();
  });
});
