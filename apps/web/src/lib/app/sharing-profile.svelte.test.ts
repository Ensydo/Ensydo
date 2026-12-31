import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profiles } from './profiles.svelte';

const invitation = { id: 'share1' };
vi.mock('@ensydo/kernel', async (actual) => ({
  ...(await actual<typeof import('@ensydo/kernel')>()),
  registerIdentity: async () => {},
  ensureOwners: async () => 0,
  takeNewKeys: async () => 0,
  rekeyLists: async () => 0,
  maintainViewLinks: async () => false,
  completePendingInvites: async () => 0,
  resendInvites: async () => 0,
  receiveChangedShares: async () => ({
    received: { invitations: [invitation], requests: [], gotKeys: true },
    seen: 'tag',
  }),
  confirmKeyVersions: async () => false,
  reencryptLists: async () => false,
}));
vi.mock('../groups.svelte', () => ({ syncGroups: async () => false }));
const { Sharing } = await import('./sharing.svelte');

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }));
afterEach(() => vi.unstubAllGlobals());

it('a profile that can’t be checked doesn’t hold back invitations (AfgZ1ESQ)', async () => {
  let changed = 0;
  const sharing = new Sharing(
    {
      me: { id: 'me' } as never,
      engine: { locked: false, spaces: async () => [] } as never,
      changed: () => void changed++,
      syncNow: async () => {},
    },
    { sync: () => Promise.reject(new TypeError('no profile')) } as unknown as Profiles,
  );
  // Still told, so it's reported.
  await expect(sharing.sync()).rejects.toThrow('no profile');
  expect(sharing.invitations).toEqual([invitation]);
  expect(changed).toBe(1);
});
