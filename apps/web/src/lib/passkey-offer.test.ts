import { beforeEach, describe, expect, it, vi } from 'vitest';

const here = vi.hoisted(() => ({ value: false }));
vi.mock('./passkeys', async (load) => ({
  ...(await load<typeof import('./passkeys')>()),
  passkeysAvailable: () => true,
  passkeyHere: () => here.value,
}));

const { feedback } = await import('./feedback.svelte');
const { newStart } = await import('./offers');
const { offerPasskey, showPasskeyOffer } = await import('./passkey-offer');

const store = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as Storage;

/** A start: the banner as GetStartedHost asks for it, with the synced ✕ in `synced` */
const start = (synced: { dismissed: boolean }, add = vi.fn()) => {
  newStart();
  for (const n of feedback.notices) feedback.clear(n.key);
  return showPasskeyOffer({
    add,
    dismissed: synced.dismissed,
    dismiss: () => (synced.dismissed = true),
  });
};
const banner = () => feedback.notices.find((n) => n.key === 'passkey-offer');

beforeEach(() => {
  store.clear();
  here.value = false;
});

describe('the passkey offer (Rahr5kXZ)', () => {
  it('shows only after an unlock that took more than a tap', () => {
    expect(start({ dismissed: false })).toBe(false);
    offerPasskey();
    expect(start({ dismissed: false })).toBe(true);
  });

  it('comes back on every start until ✕, which ends it on every device', () => {
    const synced = { dismissed: false };
    offerPasskey();
    expect(start(synced)).toBe(true);
    // A reload without reading it: again.
    expect(start(synced)).toBe(true);
    expect(start(synced)).toBe(true);
    banner()!.onclose!();
    expect(synced.dismissed).toBe(true);
    expect(start(synced)).toBe(false);
    // Another device where it's due: the synced ✕ holds there too.
    store.clear();
    offerPasskey();
    expect(start(synced)).toBe(false);
  });

  it('ends once a passkey is added, not when adding was cancelled', async () => {
    const synced = { dismissed: false };
    offerPasskey();
    const { PasskeyCancelled } = await import('./passkeys');
    const add = vi.fn().mockRejectedValueOnce(new PasskeyCancelled());
    start(synced, add);
    await banner()!.action!.run();
    expect(start(synced, add)).toBe(true);
    add.mockResolvedValueOnce({ id: 'p', key: {} });
    await banner()!.action!.run();
    expect(start(synced, add)).toBe(false);
    expect(synced.dismissed).toBe(false);
  });

  it('is not shown on a device with a passkey of its own', () => {
    offerPasskey();
    here.value = true;
    expect(start({ dismissed: false })).toBe(false);
    expect(banner()).toBeUndefined();
  });
});
