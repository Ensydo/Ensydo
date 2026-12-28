import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profiles } from './profiles.svelte';

let noted = 0;
let keysTaken: () => number;
vi.mock('@ensydo/kernel', async (actual) => ({
  ...(await actual<typeof import('@ensydo/kernel')>()),
  registerIdentity: async () => {},
  ensureOwners: async () => noted,
  takeNewKeys: async () => keysTaken(),
  rekeyLists: async () => {
    throw new TypeError('offline');
  },
}));
const { Sharing } = await import('./sharing.svelte');

describe('Sharing.sync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    noted = 0;
    keysTaken = () => 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  const changes = async () => {
    let changed = 0;
    const engine = { locked: false, spaces: async () => [] };
    const sharing = new Sharing(
      {
        me: { id: 'me' } as never,
        engine: engine as never,
        changed: () => void changed++,
        syncNow: async () => {},
      },
      {} as Profiles,
    );
    await expect(sharing.sync()).rejects.toThrow('offline');
    return changed;
  };

  it("a list's owner noted after a sync is sent, also when a later step fails (xDzlhfj8)", async () => {
    noted = 1;
    keysTaken = () => {
      throw new TypeError('offline');
    };
    expect(await changes()).toBe(1);
  });

  it("a member's new keys taken after a sync are sent (xDzlhfj8)", async () => {
    keysTaken = () => 2;
    expect(await changes()).toBe(1);
  });

  it('nothing noted: nothing to send', async () => {
    expect(await changes()).toBe(0);
  });
});
