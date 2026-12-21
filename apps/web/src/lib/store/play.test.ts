import { describe, expect, it } from 'vitest';
import type { PlanInfo } from '@ensydo/kernel';
import type { PlayOffer } from '#lib/native/bridge.js';
import { pickOffer, playManageUrl, playPrices, trialDaysLeft } from './play';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-24T12:00:00Z');

const phase = (micros: number, period = 'P1M') => ({
  micros,
  currency: 'EUR',
  formatted: `€${micros / 1e6}`,
  period,
  cycles: 0,
});
const offer = (basePlan: string, offerId: string | null, tags: string[] = [], micros = 4e6) => ({
  product: 'sync',
  basePlan,
  offerId,
  tags,
  phases: offerId ? [phase(0, 'P10D'), phase(micros)] : [phase(micros)],
});
/** The Play Console as decided (D): `trial-3d` … `trial-14d` on both base plans */
const offers: PlayOffer[] = ['monthly', 'yearly'].flatMap((plan) => [
  offer(plan, null, [], plan === 'yearly' ? 40e6 : 4e6),
  ...Array.from({ length: 12 }, (_, i) =>
    offer(plan, `t${i + 3}`, [`trial-${i + 3}d`], plan === 'yearly' ? 40e6 : 4e6),
  ),
]);

const trial = (daysLeft: number): PlanInfo => ({
  plan: 'free',
  status: 'active',
  until: new Date(NOW + daysLeft * DAY).toISOString(),
  syncs: true,
  given: false,
  trial: true,
});

describe('trialDaysLeft', () => {
  it('counts a part day as a day, as the server does', () => {
    expect(trialDaysLeft(trial(10), NOW)).toBe(10);
    expect(trialDaysLeft(trial(9.2), NOW)).toBe(10);
    expect(trialDaysLeft(trial(0.1), NOW)).toBe(1);
  });
  it('is 0 without a running trial', () => {
    expect(trialDaysLeft(null, NOW)).toBe(0);
    expect(trialDaysLeft({ ...trial(5), trial: false }, NOW)).toBe(0);
    expect(trialDaysLeft(trial(-1), NOW)).toBe(0);
  });
});

describe('pickOffer', () => {
  it('buys the free-trial offer for exactly the days left, so Play bills when our trial ends', () => {
    expect(pickOffer(offers, 'sync', 'yearly', 10)?.offerId).toBe('t10');
    expect(pickOffer(offers, 'sync', 'monthly', 14)?.offerId).toBe('t14');
  });
  it("rounds up to Play's shortest trial (3 days) near the end, never loses a day", () => {
    expect(pickOffer(offers, 'sync', 'yearly', 1)?.offerId).toBe('t3');
    expect(pickOffer(offers, 'sync', 'yearly', 2)?.offerId).toBe('t3');
  });
  it('takes the next longer offer when one is missing, the longest when none covers it', () => {
    const gaps = offers.filter((o) => o.offerId !== 't7');
    expect(pickOffer(gaps, 'sync', 'yearly', 7)?.offerId).toBe('t8');
    expect(pickOffer(offers, 'sync', 'yearly', 20)?.offerId).toBe('t14');
  });
  it('buys the base plan itself (billed now) after the trial or without one', () => {
    expect(pickOffer(offers, 'sync', 'yearly', 0)).toMatchObject({
      basePlan: 'yearly',
      offerId: null,
    });
  });
  it('buys the base plan when the Play Console has no trial offers', () => {
    const plain = offers.filter((o) => o.offerId === null);
    expect(pickOffer(plain, 'sync', 'monthly', 9)).toMatchObject({
      basePlan: 'monthly',
      offerId: null,
    });
  });
  it("never picks another base plan's or product's offer", () => {
    expect(pickOffer(offers, 'sync', 'weekly', 5)).toBeNull();
    expect(pickOffer(offers, 'other', 'yearly', 5)).toBeNull();
  });
});

describe('playPrices', () => {
  const products = {
    month: { product: 'sync', plan: 'monthly' },
    year: { product: 'sync', plan: 'yearly' },
  };
  it("shows each base plan's own price as Play gives it (the person's currency)", () => {
    expect(playPrices(offers, products)).toEqual([
      { id: 'month', amount: 4, currency: 'EUR' },
      { id: 'year', amount: 40, currency: 'EUR' },
    ]);
  });
  it('leaves out a price Play does not know', () => {
    expect(playPrices(offers, { ...products, year: { product: 'sync', plan: 'gone' } })).toEqual([
      { id: 'month', amount: 4, currency: 'EUR' },
    ]);
  });
});

describe('playManageUrl', () => {
  it("opens this app's subscription on Play's page", () => {
    const url = new URL(playManageUrl('sync'));
    expect(url.origin + url.pathname).toBe('https://play.google.com/store/account/subscriptions');
    expect(url.searchParams.get('sku')).toBe('sync');
    expect(url.searchParams.get('package')).toBe('com.ensydo.app');
  });
  it('opens all subscriptions without a product', () => {
    expect(playManageUrl(undefined)).toBe('https://play.google.com/store/account/subscriptions');
  });
});
