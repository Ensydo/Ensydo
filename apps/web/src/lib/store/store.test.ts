import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanInfo } from '@ensydo/kernel';
import { billing } from '#lib/billing.svelte.js';
import type { PlayOffer, PlayPurchase, PlaySheet } from '#lib/native/bridge.js';
import { playStore, type PlayDeps } from './index.svelte';

const DAY = 86_400_000;
const offers: PlayOffer[] = [
  ...['monthly', 'yearly'].map((basePlan) => ({
    product: 'sync',
    basePlan,
    offerId: null,
    tags: [],
    phases: [
      {
        micros: basePlan === 'yearly' ? 40e6 : 4e6,
        currency: 'EUR',
        formatted: '',
        period: basePlan === 'yearly' ? 'P1Y' : 'P1M',
        cycles: 0,
      },
    ],
  })),
  {
    product: 'sync',
    basePlan: 'yearly',
    offerId: 'y5',
    tags: ['trial-5d'],
    phases: [
      { micros: 0, currency: 'EUR', formatted: '', period: 'P5D', cycles: 1 },
      { micros: 40e6, currency: 'EUR', formatted: '', period: 'P1Y', cycles: 0 },
    ],
  },
];
const bought = (token: string, o: Partial<PlayPurchase> = {}): PlayPurchase => ({
  token,
  products: ['sync'],
  state: 'purchased',
  acknowledged: false,
  accountId: 'acc-1',
  ...o,
});
const paid: PlanInfo = {
  plan: 'year',
  status: 'active',
  until: '2027-11-25T00:00:00Z',
  syncs: true,
  given: false,
  store: 'google_play',
};

function setup(sheet: PlaySheet, held: PlayPurchase[] = []) {
  const deps = {
    account: () => 'acc-1',
    verify: vi.fn<PlayDeps['verify']>(async () => ({ plan: paid })),
    bridge: {
      billingProducts: vi.fn(async () => ({ products: offers })),
      billingBuy: vi.fn(async () => sheet),
      billingPurchases: vi.fn(async () => ({ purchases: held })),
      onUpdate: () => {},
    },
  } satisfies PlayDeps;
  return { deps, store: playStore(deps) };
}

beforeEach(() => {
  billing.offer = {
    prices: [],
    sandbox: false,
    stores: {
      google_play: {
        month: { product: 'sync', plan: 'monthly' },
        year: { product: 'sync', plan: 'yearly' },
      },
    },
  };
});

describe('the Play store', () => {
  it("shows Play's prices", async () => {
    const { store } = setup({ result: 'cancelled' });
    expect(await store.prices()).toEqual([
      { id: 'month', amount: 4, currency: 'EUR' },
      { id: 'year', amount: 40, currency: 'EUR' },
    ]);
  });

  it('buys for the billing account and has the server check the purchase', async () => {
    const { deps, store } = setup({ result: 'purchased', purchases: [bought('tok')] });
    expect(await store.buy('year', null)).toEqual({ kind: 'bought', plan: paid });
    expect(deps.bridge.billingBuy).toHaveBeenCalledWith({
      product: 'sync',
      basePlan: 'yearly',
      offerId: null,
      accountId: 'acc-1',
      oldToken: null,
    });
    expect(deps.verify).toHaveBeenCalledWith({
      provider: 'google_play',
      token: 'tok',
      product: 'sync',
    });
  });

  it("buys the trial offer during our free trial, so Play bills at the trial's end", async () => {
    const { deps, store } = setup({ result: 'purchased', purchases: [bought('tok')] });
    const trial: PlanInfo = {
      plan: 'free',
      status: 'active',
      until: new Date(Date.now() + 4.5 * DAY).toISOString(),
      syncs: true,
      given: false,
      trial: true,
    };
    await store.buy('year', trial);
    expect(deps.bridge.billingBuy).toHaveBeenCalledWith(expect.objectContaining({ offerId: 'y5' }));
  });

  it('switches a monthly plan bought in Play to yearly, replacing its purchase', async () => {
    const { deps, store } = setup({ result: 'purchased', purchases: [bought('new')] }, [
      bought('old', { acknowledged: true }),
    ]);
    await store.buy('year', { ...paid, plan: 'month' });
    expect(deps.bridge.billingBuy).toHaveBeenCalledWith(
      expect.objectContaining({ basePlan: 'yearly', oldToken: 'old' }),
    );
  });

  it('nothing is sent when the sheet is closed or the payment is pending', async () => {
    for (const result of ['cancelled', 'pending'] as const) {
      const { deps, store } = setup({ result });
      expect((await store.buy('month', null)).kind).toBe(result);
      expect(deps.verify).not.toHaveBeenCalled();
    }
  });

  it('a plan billed already is "paid elsewhere", not a failure', async () => {
    const { deps, store } = setup({ result: 'purchased', purchases: [bought('tok')] });
    deps.verify.mockResolvedValue({ error: 'already_subscribed' });
    expect(await store.buy('year', null)).toEqual({
      kind: 'paid-elsewhere',
      error: 'already_subscribed',
    });
  });

  it('a subscription this Google account holds already is sent again (a reinstall)', async () => {
    const { deps, store } = setup({ result: 'owned' }, [bought('held', { acknowledged: true })]);
    expect(await store.buy('year', null)).toEqual({ kind: 'bought', plan: paid });
    expect(deps.verify).toHaveBeenCalledWith(expect.objectContaining({ token: 'held' }));
  });

  it("one held for another Ensydo account isn't sent: paid elsewhere", async () => {
    const { deps, store } = setup({ result: 'owned' }, [bought('held', { accountId: 'acc-2' })]);
    expect(await store.buy('year', null)).toEqual({ kind: 'paid-elsewhere', error: 'claimed' });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it("a purchase the server says is someone else's is paid elsewhere", async () => {
    const { deps, store } = setup({ result: 'purchased', purchases: [bought('tok')] });
    deps.verify.mockResolvedValue({ error: 'wrong_account' });
    expect((await store.buy('year', null)).kind).toBe('paid-elsewhere');
  });

  it("says when Play's sheet starts with free days: only when Play gives the trial offer", async () => {
    const { deps, store } = setup({ result: 'cancelled' });
    const trial: PlanInfo = {
      plan: 'free',
      status: 'active',
      until: new Date(Date.now() + 4.5 * DAY).toISOString(),
      syncs: true,
      given: false,
      trial: true,
    };
    const until = await store.freeUntil('year', trial);
    expect(Date.parse(until!) - Date.now()).toBeGreaterThan(4.9 * DAY);
    expect(Date.parse(until!) - Date.now()).toBeLessThan(5.1 * DAY);
    // This Google account had Play's trial already: Play lists no trial offer, bills at once.
    deps.bridge.billingProducts.mockResolvedValue({
      products: offers.filter((o) => o.offerId === null),
    });
    expect(await playStore(deps).freeUntil('year', trial)).toBeNull();
    expect(await store.freeUntil('year', null)).toBeNull();
  });

  it('restores only purchases the server never acknowledged', async () => {
    const { deps, store } = setup({ result: 'cancelled' }, [
      bought('seen', { acknowledged: true }),
      bought('lost'),
      bought('waits', { state: 'pending' }),
      bought('other-app', { products: ['else'] }),
    ]);
    expect(await store.restore()).toEqual(paid);
    expect(deps.verify).toHaveBeenCalledTimes(1);
    expect(deps.verify).toHaveBeenCalledWith(expect.objectContaining({ token: 'lost' }));
  });

  it("doesn't sell a price the server doesn't sell in Play", async () => {
    const { store } = setup({ result: 'cancelled' });
    billing.offer = { prices: [], sandbox: false, stores: { google_play: { year: paidProduct } } };
    expect(await store.buy('month', null)).toEqual({ kind: 'failed', error: 'not_sold' });
  });
});

const paidProduct = { product: 'sync', plan: 'yearly' };
