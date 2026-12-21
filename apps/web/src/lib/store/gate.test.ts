import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanInfo } from '@ensydo/kernel';

/** The Play build or not (platform.ts), and whether its APK has Billing.kt (bridge.ts) */
const env = vi.hoisted(() => ({ native: true, bridge: true, flag: true }));
vi.mock('#lib/native/platform.js', async (real) => ({
  ...(await real<object>()),
  get isNative() {
    return env.native;
  },
}));
vi.mock('#lib/native/bridge.js', async (real) => {
  const mod = await real<{ native: object }>();
  return {
    ...mod,
    native: {
      ...mod.native,
      get playBilling() {
        return env.bridge
          ? {
              billingProducts: async () => ({ products: [] }),
              billingBuy: async () => ({ result: 'cancelled' }),
              billingPurchases: async () => ({ purchases: [] }),
              onUpdate: () => {},
            }
          : null;
      },
    },
  };
});

const { billing } = await import('#lib/billing.svelte.js');
const { playBillingFlag } = await import('#lib/dev-flags.svelte.js');
const { currentStore, manageWhere, playHere, restorePurchases } = await import('./index.svelte');

const account = () => 'acc-1';
const paid = (store: PlanInfo['store']): PlanInfo => ({
  plan: 'year',
  status: 'active',
  until: '2027-11-25T00:00:00Z',
  syncs: true,
  given: false,
  store,
});

beforeEach(() => {
  env.native = true;
  env.bridge = true;
  env.flag = true;
  vi.spyOn(playBillingFlag, 'on').mockImplementation(() => env.flag);
  billing.sells = false;
  billing.offer = {
    prices: [{ id: 'year', amount: 40, currency: 'EUR' }],
    sandbox: false,
    stores: { google_play: { year: { product: 'sync', plan: 'yearly' } } },
  };
});

describe('where Sync is bought', () => {
  it('the Play build buys through Google Play, never the web checkout', () => {
    expect(currentStore(account)?.id).toBe('google_play');
    expect(playHere(account)).not.toBeNull();
  });

  it('the Play build sells nothing with the flag off, in an old APK, or when the server has no Play products', async () => {
    env.flag = false;
    expect(currentStore(account)).toBeNull();
    expect(await restorePurchases(account, async () => {})).toBe(false);
    env.flag = true;
    env.bridge = false;
    expect(currentStore(account)).toBeNull();
    env.bridge = true;
    billing.offer = { prices: [], sandbox: false };
    expect(currentStore(account)).toBeNull();
  });

  it('the web (and the F-Droid build) buys through the web checkout', () => {
    env.native = false;
    billing.sells = true;
    expect(currentStore(account)?.id).toBe('web');
    expect(playHere(account)).toBeNull();
  });
});

describe('where a plan is managed', () => {
  it("Play's plans in Play, everywhere", () => {
    expect(manageWhere(paid('google_play'))).toBe('google_play');
    billing.sells = true;
    expect(manageWhere(paid('google_play'))).toBe('google_play');
  });

  it("a plan paid on the web: the provider's page on the web, only words in the Play build", () => {
    billing.sells = true;
    expect(manageWhere(paid('web'))).toBe('web');
    billing.sells = false;
    expect(manageWhere(paid('web'))).toBe('elsewhere');
  });

  it('a free plan or none has nothing to manage', () => {
    expect(manageWhere(null)).toBeNull();
    expect(manageWhere({ ...paid(undefined), plan: 'free' })).toBeNull();
  });
});
