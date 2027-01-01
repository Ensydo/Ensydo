import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({ NetworkError: class NetworkError extends Error {} }));
vi.mock('../kdf', () => ({}));
vi.mock('../passkeys', () => ({}));
vi.mock('../passkey-offer', () => ({}));
vi.mock('../device-link', () => ({}));
vi.mock('../app-handoff', () => ({}));
vi.mock('../reauth.svelte', () => ({}));
const bindDevice = vi.fn<() => Promise<void>>();
vi.mock('../device', () => ({ bindDevice }));
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { Account } = await import('./account.svelte');
const { NetworkError } = await import('../api');

const key = new Uint8Array(32);
const account = (me: object = { id: 'u' }) => new Account({ me, storage: {} } as never);
beforeEach(() => bindDevice.mockReset().mockResolvedValue());

describe('Account.keepsUnlocked', () => {
  it('not while the app starts after a login, until the device is bound', async () => {
    const a = account();
    a.starting(true);
    expect(a.keepsUnlocked).toBe(false);
    await a.unlocked(key, true);
    expect(a.keepsUnlocked).toBe(true);
  });

  it('not while the server could not be reached; a later sync binds it', async () => {
    const a = account();
    a.starting(true);
    bindDevice.mockRejectedValueOnce(new NetworkError('offline'));
    await a.unlocked(key, true);
    expect(a.keepsUnlocked).toBe(false);
    await a.bindIfNeeded();
    expect(a.keepsUnlocked).toBe(true);
  });

  it('at once where nothing has to be bound: unlocked by the device, or no account', () => {
    const a = account();
    a.starting(false);
    expect(a.keepsUnlocked).toBe(true);
    const local = account({ id: 'u', local: true });
    local.starting(true);
    expect(local.keepsUnlocked).toBe(true);
  });
});
